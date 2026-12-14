import type { DictSummary } from "./data";

export interface Language {
  code: string;
  native: string;
  english: string;
  tag?: string;
}

interface Entry {
  lang: string;
  name: string;
  nameLang: string;
  short?: string;
}

const LANGUAGES: Language[] = [
  { code: "en", native: "English", english: "English" },
  { code: "lzh", native: "文言", english: "Classical Chinese", tag: "zh-Hant" },
  { code: "fr", native: "Français", english: "French" },
  { code: "de", native: "Deutsch", english: "German" },
  { code: "ru", native: "Русский", english: "Russian" },
  { code: "nl", native: "Nederlands", english: "Dutch" },
  { code: "pl", native: "Polski", english: "Polish" },
  { code: "cs", native: "Čeština", english: "Czech" },
  { code: "el", native: "Ελληνικά", english: "Greek" },
  { code: "pt", native: "Português", english: "Portuguese" },
  { code: "es", native: "Español", english: "Spanish" },
  { code: "it", native: "Italiano", english: "Italian" },
  { code: "ja", native: "日本語", english: "Japanese" },
  { code: "zh", native: "中文", english: "Chinese", tag: "zh-Hant" },
  { code: "vi", native: "Tiếng Việt", english: "Vietnamese" },
  { code: "tok", native: "Toki Pona", english: "Toki Pona" },
  { code: "eo", native: "Esperanto", english: "Esperanto" },
];

const ENTRIES: Record<string, Entry> = {
  "webster-1913": { lang: "en", name: "Webster's 1913", nameLang: "en" },
  "johnson-1755": {
    lang: "en",
    name: "Johnson's Dictionary 1755",
    nameLang: "en",
  },
  wordnet: { lang: "en", name: "WordNet", nameLang: "en" },
  "wiktionary-en": { lang: "en", name: "Wiktionary", nameLang: "en" },
  "wiktionary-fr": { lang: "fr", name: "Wiktionnaire", nameLang: "fr" },
  "wiktionary-de": { lang: "de", name: "Wiktionary (Deutsch)", nameLang: "de" },
  "wiktionary-ru": { lang: "ru", name: "Викисловарь", nameLang: "ru" },
  "wiktionary-nl": { lang: "nl", name: "WikiWoordenboek", nameLang: "nl" },
  "wiktionary-pl": { lang: "pl", name: "Wikisłownik", nameLang: "pl" },
  "wiktionary-cs": { lang: "cs", name: "Wikislovník", nameLang: "cs" },
  "wiktionary-el": { lang: "el", name: "Βικιλεξικό", nameLang: "el" },
  "wiktionary-simple": {
    lang: "en",
    name: "Simple English Wiktionary",
    nameLang: "en",
    short: "Simple English",
  },
  "wiktionary-pt": { lang: "pt", name: "Wikcionário", nameLang: "pt" },
  "wiktionary-es": { lang: "es", name: "Wikcionario", nameLang: "es" },
  "wiktionary-it": { lang: "it", name: "Wikizionario", nameLang: "it" },
  "wiktionary-ja": { lang: "ja", name: "ウィクショナリー", nameLang: "ja" },
  "wiktionary-zh": { lang: "zh", name: "維基詞典", nameLang: "zh-Hant" },
  "wiktionary-vi": {
    lang: "vi",
    name: "Wiktionary (Tiếng Việt)",
    nameLang: "vi",
    short: "Wiktionary VI",
  },
  "toki-pona": { lang: "tok", name: "lipu Linku", nameLang: "tok" },
  "reta-vortaro": { lang: "eo", name: "Reta Vortaro", nameLang: "eo" },
  shuowen: {
    lang: "lzh",
    name: "Shuowen Jiezi 說文解字",
    nameLang: "en",
    short: "Shuowen 說文解字",
  },
};

export interface Group<T> {
  language: Language;
  dicts: T[];
}

export const OTHER: Language = {
  code: "",
  native: "Other",
  english: "Other",
};

export const langTag = (l: Language): string => l.tag ?? l.code;

export const shortName = (d: Pick<DictSummary, "id" | "name">): string => {
  const e = ENTRIES[d.id];
  return e ? (e.short ?? e.name) : d.name;
};

export const displayName = (d: Pick<DictSummary, "id" | "name">): string =>
  ENTRIES[d.id]?.name ?? d.name;

// The language of the name itself, for the lang attribute; "" when unknown.
export const nameLang = (id: string): string => ENTRIES[id]?.nameLang ?? "";

// English first, then the rest by English name; unknown ids sort last under Other.
export function groupDicts<T extends Pick<DictSummary, "id">>(
  dicts: T[],
): Group<T>[] {
  const buckets = new Map<string, T[]>();
  for (const d of dicts) {
    const code = ENTRIES[d.id]?.lang ?? "";
    buckets.set(code, [...(buckets.get(code) ?? []), d]);
  }
  const rest = LANGUAGES.slice(1).sort((a, b) =>
    a.english.localeCompare(b.english, "en"),
  );
  const order = [LANGUAGES[0]!, ...rest, OTHER];
  return order.flatMap((language) => {
    const list = buckets.get(language.code);
    return list ? [{ language, dicts: list }] : [];
  });
}
