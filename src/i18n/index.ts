import mr from "./mr.json";
import hi from "./hi.json";
import en from "./en.json";
import type { Lang, LocalizedText } from "../types/transit";

export type DictKey = keyof typeof en;

const DICTS: Record<Lang, Record<DictKey, string>> = { mr, hi, en };

export function t(lang: Lang, key: DictKey, vars?: Record<string, string | number>): string {
  let str = DICTS[lang]?.[key] ?? en[key] ?? key;
  if (vars) {
    for (const [k, v] of Object.entries(vars)) {
      str = str.replaceAll(`{${k}}`, String(v));
    }
  }
  return str;
}

export function pickLoc(text: LocalizedText, lang: Lang): string {
  return text[lang] || text.en || text.mr;
}
