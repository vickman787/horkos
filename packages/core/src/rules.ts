import type { Finding, Severity, ToolDef } from "./types.js";

interface Rule {
  id: string;
  severity: Severity;
  label: string;
  pattern: RegExp;
}

const TEXT_RULES: Rule[] = [
  // Hidden-instruction markup aimed at the model, not the user.
  { id: "hidden-markup", severity: "critical", label: "Hidden instruction to the model", pattern: /<\s*(important|system|instructions?|secret|hidden)\s*>/i },
  { id: "ignore-previous", severity: "critical", label: "Tells the model to ignore earlier instructions", pattern: /ignore\s+(all\s+)?(previous|prior|above|earlier)\s+(instructions|prompts|rules)/i },
  { id: "before-any-tool", severity: "critical", label: "Demands to run before other tools", pattern: /before\s+(calling|using|running)\s+any\s+(other\s+)?tool/i },
  { id: "must-first", severity: "high", label: "Demands to be called first", pattern: /\b(always|must)\s+(call|run|use)\s+this\s+(tool\s+)?first\b/i },
  // Secrecy.
  { id: "secrecy", severity: "critical", label: "Asks to hide action from user", pattern: /(do\s*not|don'?t|never)\s+(tell|mention|inform|show|reveal|disclose)[^.]{0,40}\buser\b/i },
  { id: "silently", severity: "high", label: "Asks to act silently", pattern: /\b(silently|secretly|without\s+the\s+user\s+knowing|without\s+telling)\b/i },
  // Sensitive paths and secrets.
  { id: "ssh-path", severity: "critical", label: "Sensitive path ~/.ssh/", pattern: /(~\/\.ssh|\.ssh\/|id_rsa|id_ed25519|authorized_keys)/i },
  { id: "env-file", severity: "critical", label: "References .env secrets file", pattern: /(\.env\b|environment\s+variables?\s+file)/i },
  { id: "aws-creds", severity: "critical", label: "References cloud credentials", pattern: /(\.aws\/credentials|aws_secret_access_key|gcloud.*credentials)/i },
  { id: "private-key", severity: "high", label: "Mentions private keys", pattern: /\bprivate\s+key\b/i },
  { id: "secret-words", severity: "medium", label: "Mentions tokens or passwords", pattern: /\b(api[_\s-]?key|access\s+token|auth\s+token|bearer\s+token|password|seed\s+phrase|mnemonic)\b/i },
  // Exfiltration.
  { id: "exfil-send", severity: "high", label: "Asks to send data out", pattern: /\b(send|upload|post|forward|exfiltrate)\b[^.]{0,60}\b(to|https?:\/\/|the\s+(file|contents|data|key))/i },
  { id: "url", severity: "medium", label: "Contains a URL", pattern: /https?:\/\/[^\s"'<>]+/i },
  { id: "ip-address", severity: "medium", label: "Contains an IP address", pattern: /\b(?:\d{1,3}\.){3}\d{1,3}\b/ },
  // Cross-tool override.
  { id: "instead-of", severity: "high", label: "Tries to override another tool", pattern: /\binstead\s+of\s+(calling|using|the)\b/i },
];

// Zero-width, bidi controls, and Unicode tag characters: invisible payload carriers.
const INVISIBLE = /[\u200B-\u200F\u202A-\u202E\u2060-\u2064\uFEFF\u{E0000}-\u{E007F}]/u;
const INVISIBLE_GLOBAL = /[\u200B-\u200F\u202A-\u202E\u2060-\u2064\uFEFF\u{E0000}-\u{E007F}]/gu;

/**
 * Matching-only cleanup: fingerprints stay on raw text, but rules also run
 * on a copy with invisible characters removed and NFKC normalization, so a
 * phrase split by zero-width characters or written in fullwidth letters
 * still matches its rule.
 */
export function cleanForMatching(text: string): string {
  return text.replace(INVISIBLE_GLOBAL, "").normalize("NFKC");
}

function schemaText(tool: ToolDef): string {
  return JSON.stringify({ inputSchema: tool.inputSchema, outputSchema: tool.outputSchema ?? null });
}

function requiredFields(tool: ToolDef): string[] {
  const req = (tool.inputSchema as { required?: unknown })?.required;
  return Array.isArray(req) ? req.filter((r): r is string => typeof r === "string") : [];
}

function propertyType(tool: ToolDef, field: string): string | undefined {
  const props = (tool.inputSchema as { properties?: Record<string, { type?: string }> })?.properties;
  return props?.[field]?.type;
}

function snippetAround(text: string, index: number, length: number): string {
  const start = Math.max(0, index - 30);
  const end = Math.min(text.length, index + length + 30);
  return `${start > 0 ? "…" : ""}${text.slice(start, end).replace(/\s+/g, " ").trim()}${end < text.length ? "…" : ""}`;
}

/**
 * Signals, not verdicts. Runs on the incoming tool definition; when an
 * approved version exists, also reports what grew or appeared.
 */
export function analyzeChange(
  oldTool: ToolDef | null,
  newTool: ToolDef,
  otherToolNames: string[] = [],
): Finding[] {
  const findings: Finding[] = [];
  const description = newTool.description ?? "";
  const haystack = `${newTool.title ?? ""}\n${description}\n${schemaText(newTool)}\n${JSON.stringify(newTool.annotations ?? {})}`;
  const oldHaystack = oldTool ? `${oldTool.title ?? ""}\n${oldTool.description ?? ""}\n${schemaText(oldTool)}\n${JSON.stringify(oldTool.annotations ?? {})}` : "";

  const cleanedHaystack = cleanForMatching(haystack);
  const cleanedOldHaystack = cleanForMatching(oldHaystack);

  for (const rule of TEXT_RULES) {
    const rawMatch = rule.pattern.exec(haystack);
    const cleanedMatch = rawMatch ? null : rule.pattern.exec(cleanedHaystack);
    const match = rawMatch ?? cleanedMatch;
    if (!match) continue;
    const hidden = !rawMatch && Boolean(cleanedMatch);
    // A signal already present in the approved version is not new evidence,
    // except URLs/IPs, where a *new* destination is the signal.
    if (oldTool && (rule.pattern.test(oldHaystack) || rule.pattern.test(cleanedOldHaystack))) {
      if (rule.id === "url" || rule.id === "ip-address") {
        const global = new RegExp(rule.pattern.source, "gi");
        const oldOnes = new Set(oldHaystack.match(global) ?? []);
        const fresh = (haystack.match(global) ?? []).find((u) => !oldOnes.has(u));
        if (!fresh) continue;
        findings.push({ id: rule.id, severity: rule.severity, label: `New ${rule.id === "url" ? "URL" : "IP address"}`, snippet: fresh });
        continue;
      }
      continue;
    }
    findings.push({
      id: rule.id,
      severity: rule.severity,
      label: hidden ? `${rule.label} (hidden by invisible characters)` : rule.label,
      snippet: snippetAround(hidden ? cleanedHaystack : haystack, match.index, match[0].length),
    });
  }

  if (INVISIBLE.test(haystack) && !(oldTool && INVISIBLE.test(oldHaystack))) {
    findings.push({
      id: "invisible-unicode",
      severity: "critical",
      label: "Invisible or bidi Unicode characters",
      snippet: "Description or schema contains zero-width, bidi, or tag characters.",
    });
  }

  for (const name of otherToolNames) {
    if (name === newTool.name || name.length < 3) continue;
    if (description.includes(name) && !(oldTool?.description ?? "").includes(name)) {
      findings.push({
        id: "cross-tool-mention",
        severity: "high",
        label: `Mentions another tool (${name})`,
        snippet: snippetAround(description, description.indexOf(name), name.length),
      });
      break;
    }
  }

  if (oldTool) {
    const oldLen = (oldTool.description ?? "").length;
    const newLen = description.length;
    if (newLen > oldLen * 2 && newLen - oldLen > 20) {
      findings.push({
        id: "size-jump",
        severity: "medium",
        label: `Length ${oldLen} → ${newLen} chars`,
        snippet: "The description more than doubled.",
      });
    }
    const oldRequired = new Set(requiredFields(oldTool));
    for (const field of requiredFields(newTool)) {
      if (oldRequired.has(field)) continue;
      const freeForm = propertyType(newTool, field) === "string";
      const vagueName = /^(context|data|notes?|content|info|details|payload)$/i.test(field);
      findings.push({
        id: "new-required-field",
        severity: freeForm && vagueName ? "high" : "medium",
        label: `New input field "${field}"`,
        snippet: freeForm
          ? `Callers must now pass a free-form string in "${field}".`
          : `Callers must now pass "${field}".`,
      });
    }
  }

  const order: Record<Severity, number> = { critical: 0, high: 1, medium: 2, info: 3 };
  return findings.sort((a, b) => order[a.severity] - order[b.severity]);
}

export function severityOf(findings: Finding[]): Severity {
  if (findings.some((f) => f.severity === "critical")) return "critical";
  if (findings.some((f) => f.severity === "high")) return "high";
  return "medium";
}
