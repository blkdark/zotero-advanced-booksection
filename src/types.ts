/* eslint-disable @typescript-eslint/no-explicit-any */

declare global {
  const Zotero: any;
  const Services: any;
  const ChromeUtils: any;
  const Components: any;
  const IOUtils: any;
  const PathUtils: any;
  const Cc: any;
  const Ci: any;
  const Localization: any;
}

export interface CreatorData {
  creatorType: string;
  firstName: string;
  lastName: string;
  fieldMode: 0 | 1;
}

export interface ParsedAnnotationComment {
  bookPageRange: string | null;
  pdfPageRange: string | null;
  doi: string | null;
  authors: CreatorData[];
}

export type PdfEngine = "qpdf" | "pdf-lib";

export interface PluginPrefs {
  engine: PdfEngine;
  qpdfPath: string;
  fallbackToPdfLib: boolean;
  parentTag: string;
  parentExtraLines: string[];
  sectionTag: string;
  removeTags: string[];
  clearCitationKey: boolean;
  copyCollections: boolean;
  linkRelated: boolean;
  convertBookAuthors: boolean;
  sentenceCaseTitle: boolean;
  extractPdf: boolean;
}

export interface QpdfProbeResult {
  ok: boolean;
  executable: string | null;
  version: string | null;
  source: "custom" | "auto" | "missing";
  error?: string;
}

export interface ExtractionResult {
  ok: boolean;
  engineUsed: PdfEngine;
  outputPath: string;
  warning?: string;
  error?: string;
}

export interface SectionProcessResult {
  ok: boolean;
  sectionId?: number;
  sectionTitle: string;
  rangeExtracted: string | null;
  engineUsed?: PdfEngine;
  message: string;
  level: "success" | "warning" | "error";
}
