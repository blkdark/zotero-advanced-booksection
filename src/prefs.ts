import { parseExtraLines } from "./parser.js";
import type { PdfEngine, PluginPrefs } from "./types.js";

export const PLUGIN_ID = "advanced-booksection@local";
export const PREF_BRANCH = "extensions.advanced-booksection.";

export const DEFAULT_PREFS = {
  engine: "qpdf" as PdfEngine,
  qpdfPath: "",
  fallbackToPdfLib: false,
  parentTag: "BookChapter",
  parentExtraLines: "",
  sectionTag: "Chapter",
  removeTags: "BookChapter, fullText, Obsidian",
  clearCitationKey: true,
  copyCollections: true,
  linkRelated: true,
  convertBookAuthors: false,
  sentenceCaseTitle: true,
  extractPdf: true,
} as const;

export function getRawPref<T>(key: keyof typeof DEFAULT_PREFS): T {
  const fullKey = PREF_BRANCH + key;
  try {
    const value = Zotero.Prefs.get(fullKey, true);
    if (value !== undefined && value !== null) {
      return value as T;
    }
  } catch {
    // Fallback to default below
  }
  return DEFAULT_PREFS[key] as T;
}

export function setRawPref(key: keyof typeof DEFAULT_PREFS, value: string | boolean | number): void {
  Zotero.Prefs.set(PREF_BRANCH + key, value, true);
}

export function parseTagList(csv: string): string[] {
  if (!csv || !csv.trim()) return [];
  return csv
    .split(",")
    .map((t) => t.trim())
    .filter((t) => t.length > 0);
}

export function getPrefs(): PluginPrefs {
  const rawEngine = String(getRawPref<string>("engine") || "qpdf").trim();
  const engine: PdfEngine = rawEngine === "pdf-lib" ? "pdf-lib" : "qpdf";

  return {
    engine,
    qpdfPath: String(getRawPref<string>("qpdfPath") || "").trim(),
    fallbackToPdfLib: Boolean(getRawPref<boolean>("fallbackToPdfLib")),
    parentTag: String(getRawPref<string>("parentTag") ?? DEFAULT_PREFS.parentTag).trim(),
    parentExtraLines: parseExtraLines(
      String(getRawPref<string>("parentExtraLines") ?? DEFAULT_PREFS.parentExtraLines)
    ),
    sectionTag: String(getRawPref<string>("sectionTag") ?? DEFAULT_PREFS.sectionTag).trim(),
    removeTags: parseTagList(String(getRawPref<string>("removeTags") ?? DEFAULT_PREFS.removeTags)),
    clearCitationKey: Boolean(getRawPref<boolean>("clearCitationKey")),
    copyCollections: Boolean(getRawPref<boolean>("copyCollections")),
    linkRelated: Boolean(getRawPref<boolean>("linkRelated")),
    convertBookAuthors: Boolean(getRawPref<boolean>("convertBookAuthors")),
    sentenceCaseTitle: Boolean(getRawPref<boolean>("sentenceCaseTitle")),
    extractPdf: Boolean(getRawPref<boolean>("extractPdf")),
  };
}
