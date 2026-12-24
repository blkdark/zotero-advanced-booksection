import { PDFDocument } from "pdf-lib";
import { parsePageRangeToIndices } from "./parser.js";

export interface PdfLibExtractOptions {
  sourceBytes: Uint8Array;
  range: string;
  title?: string;
}

/**
 * Extracts pages from an in-memory PDF Uint8Array using pdf-lib.
 * Pure JS, cross-platform, no external binary required.
 */
export async function extractPagesFromBytes(options: PdfLibExtractOptions): Promise<{
  bytes: Uint8Array;
  pageCount: number;
  totalSourcePages: number;
}> {
  const { sourceBytes, range, title } = options;

  const srcDoc = await PDFDocument.load(sourceBytes, {
    ignoreEncryption: true,
    updateMetadata: false,
  });

  const totalSourcePages = srcDoc.getPageCount();
  const pageIndices = parsePageRangeToIndices(range, totalSourcePages);

  const outDoc = await PDFDocument.create({ updateMetadata: true });
  if (title && title.trim()) {
    outDoc.setTitle(title.trim());
  }

  const copiedPages = await outDoc.copyPages(srcDoc, pageIndices);
  for (const page of copiedPages) {
    outDoc.addPage(page);
  }

  const bytes = await outDoc.save();
  return {
    bytes,
    pageCount: pageIndices.length,
    totalSourcePages,
  };
}

// Register on globalThis when loaded inside Zotero via loadSubScript
const g = globalThis as Record<string, unknown>;
g.__ABS_PdfLibEngine = {
  extractPagesFromBytes,
};
