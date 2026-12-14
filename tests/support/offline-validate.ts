// Offline stand-in for the AniMark service in unit tests. It only checks structure (known diagram
// header, balanced brackets); real parsing and validation happen server-side and are not tested here.
import CATALOG from "../fixtures/diagram-catalog.json";

const HEADERS = new Set(CATALOG.map((e) => e.id));

export interface OfflineVerdict {
  valid: boolean;
  errors: Array<{ line?: number; code?: string; message: string }>;
  warnings?: Array<{ line?: number; code?: string; message: string }>;
}

export function validateDslOffline(dsl: string): OfflineVerdict {
  const code = dsl
    .split("\n")
    .filter((l) => !/^\s*(\/\/|%%)/.test(l))
    .join("\n")
    .replace(/"[^"\n]*"/g, '""');
  const errors: OfflineVerdict["errors"] = [];

  const header = code.trim().replace(/^animark\s+/i, "").split(/\s/)[0]?.toLowerCase().replace(/-beta$/, "") ?? "";
  if (!HEADERS.has(header)) errors.push({ message: `Unknown diagram header "${header}"` });

  const open: string[] = [];
  const pairs: Record<string, string> = { "}": "{", "]": "[", ")": "(" };
  // ER crow's feet (`||--o{`) and sequence arrows (`-)`) contain brackets that do not pair up
  for (const c of code.replace(/[|}o{]{2}(--|\.\.)[|}o{]{2}/g, "--").replace(/-{1,2}\)/g, "->")) {
    if ("{[(".includes(c)) open.push(c);
    else if (c in pairs && open.pop() !== pairs[c]) {
      errors.push({ message: `Unbalanced "${c}"` });
      break;
    }
  }
  if (!errors.length && open.length) errors.push({ message: `Unclosed "${open.at(-1)}"` });

  return { valid: errors.length === 0, errors };
}
