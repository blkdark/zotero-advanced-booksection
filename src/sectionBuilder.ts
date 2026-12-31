import {
  isNumericPdfRange,
  mergeExtraLines,
  parseAnnotationComment,
  sanitizeFileName,
  toSentenceCase,
} from "./parser.js";
import { extractPdfPages } from "./pdfExtractor.js";
import type { CreatorData, PluginPrefs, SectionProcessResult } from "./types.js";

const BOOK_TO_SECTION_FIELDS = [
  "volume",
  "numberOfVolumes",
  "series",
  "seriesNumber",
  "edition",
  "place",
  "publisher",
  "date",
  "ISBN",
  "DOI",
  "language",
  "url",
  "accessDate",
  "archive",
  "archiveLocation",
  "libraryCatalog",
  "callNumber",
  "rights",
] as const;

type TraceFn = (step: string) => Promise<void>;

function isFieldValidForType(fieldName: string, itemTypeID: number): boolean {
  try {
    const fieldID = Zotero.ItemFields.getID(fieldName);
    if (!fieldID) return false;
    return Boolean(Zotero.ItemFields.isValidForType(fieldID, itemTypeID));
  } catch {
    return false;
  }
}

function getValidCreatorType(creatorType: string, itemTypeID: number): string | null {
  try {
    const creatorTypeID = Zotero.CreatorTypes.getID(creatorType);
    if (!creatorTypeID) return null;
    if (Zotero.CreatorTypes.isValidForItemType(creatorTypeID, itemTypeID)) {
      return creatorType;
    }
  } catch {
    // Ignore
  }
  return null;
}

function findSourcePdfAttachment(annotationItem: any, topItem: any): any | null {
  const parent = annotationItem.parentItem;
  if (parent && parent.isPDFAttachment && parent.isPDFAttachment()) {
    return parent;
  }

  if (topItem && typeof topItem.getAttachments === "function") {
    const attIDs: number[] = topItem.getAttachments();
    for (const id of attIDs) {
      const att = Zotero.Items.get(id);
      if (att && att.isPDFAttachment && att.isPDFAttachment()) {
        return att;
      }
    }
  }

  return null;
}

function copyBookMetadataToSection(
  book: any,
  section: any,
  convertBookAuthors: boolean
): CreatorData[] {
  const sectionTypeID: number = section.itemTypeID;
  const bookTypeID: number = book.itemTypeID;

  // Map book title -> bookTitle
  if (isFieldValidForType("bookTitle", sectionTypeID) && isFieldValidForType("title", bookTypeID)) {
    const bookTitle = book.getField("title");
    if (bookTitle) {
      section.setField("bookTitle", bookTitle);
    }
  }

  // Copy compatible bibliographic fields
  for (const field of BOOK_TO_SECTION_FIELDS) {
    if (!isFieldValidForType(field, sectionTypeID) || !isFieldValidForType(field, bookTypeID)) {
      continue;
    }
    try {
      const val = book.getField(field);
      if (val) {
        section.setField(field, val);
      }
    } catch {
      // Field not present on source item type
    }
  }

  // Copy creators from parent book
  const parentCreators = (book.getCreators && book.getCreators()) || [];
  const copiedCreators: CreatorData[] = [];

  for (const c of parentCreators) {
    // Zotero's getCreators() returns internal format with numeric creatorTypeID (not creatorType string)
    let targetType: string =
      c.creatorType ||
      (typeof c.creatorTypeID === "number" ? Zotero.CreatorTypes.getName(c.creatorTypeID) : "") ||
      "author";
    if (targetType === "author" && convertBookAuthors) {
      targetType = "bookAuthor";
    }

    const validType = getValidCreatorType(targetType, sectionTypeID);
    if (!validType) {
      const fallback = getValidCreatorType("contributor", sectionTypeID);
      if (!fallback) continue;
      targetType = fallback;
    } else {
      targetType = validType;
    }

    copiedCreators.push({
      creatorType: targetType,
      firstName: c.firstName || "",
      lastName: c.lastName || "",
      fieldMode: c.fieldMode ? 1 : 0,
    });
  }

  // Sort copied parent creators so editors always immediately follow chapter authors
  copiedCreators.sort((a, b) => {
    const rank = (type: string) => {
      if (type === "editor") return 0;
      if (type === "seriesEditor") return 1;
      if (type === "bookAuthor") return 2;
      if (type === "author") return 3;
      return 4;
    };
    return rank(a.creatorType) - rank(b.creatorType);
  });

  return copiedCreators;
}

async function removeTempFileIfExists(path: string): Promise<void> {
  try {
    if (await IOUtils.exists(path)) {
      await IOUtils.remove(path);
    }
  } catch {
    // Non-fatal cleanup error
  }
}

export async function createBookSectionFromAnnotation(
  annotationItem: any,
  prefs: PluginPrefs,
  rootURI: string,
  trace?: TraceFn
): Promise<SectionProcessResult> {
  const log = trace || (async () => {});

  if (!annotationItem || !annotationItem.isAnnotation || !annotationItem.isAnnotation()) {
    return {
      ok: false,
      sectionTitle: "",
      rangeExtracted: null,
      level: "error",
      message: "The selected item is not an annotation.",
    };
  }

  await log("builder:getTopLevel");
  const topItems = Zotero.Items.getTopLevel([annotationItem]);
  const topItem = topItems && topItems[0];
  if (!topItem) {
    return {
      ok: false,
      sectionTitle: "",
      rangeExtracted: null,
      level: "error",
      message: "Could not locate the parent book item for this annotation.",
    };
  }

  const sourceAttachment = findSourcePdfAttachment(annotationItem, topItem);

  // Update parent book (tag and optional Extra lines — never inherited by the new bookSection)
  let parentChanged = false;
  if (prefs.parentTag) {
    await log("builder:tagParent");
    if (topItem.addTag(prefs.parentTag)) {
      parentChanged = true;
    }
  }

  if (prefs.parentExtraLines.length > 0 && isFieldValidForType("extra", topItem.itemTypeID)) {
    await log("builder:parentExtra");
    const existingExtra = String(topItem.getField("extra") || "");
    const mergedExtra = mergeExtraLines(existingExtra, prefs.parentExtraLines);
    if (mergedExtra !== existingExtra) {
      topItem.setField("extra", mergedExtra);
      parentChanged = true;
    }
  }

  if (parentChanged) {
    await topItem.saveTx();
  }

  // Create bookSection cleanly without duplicating/trashing full-book PDFs
  await log("builder:createSectionItem");
  const section = new Zotero.Item("bookSection");
  section.libraryID = topItem.libraryID;

  const baseCreators = copyBookMetadataToSection(topItem, section, prefs.convertBookAuthors);

  // Title from highlighted annotation text (sentence case enabled by default)
  const rawSectionTitle = (annotationItem.annotationText || "").trim() || "Untitled chapter";
  const sectionTitle = prefs.sentenceCaseTitle ? toSentenceCase(rawSectionTitle) : rawSectionTitle;
  section.setField("title", sectionTitle);

  // Parse [bookPages], {pdfPages}, optional (doi), and author(s) from annotation comment
  const parsed = parseAnnotationComment(annotationItem.annotationComment);

  if (parsed.bookPageRange) {
    section.setField("pages", parsed.bookPageRange);
  }

  if (parsed.pdfPageRange) {
    const newLine = `PageExtract: [${parsed.pdfPageRange}]`;
    section.setField("extra", newLine);
  }

  // Replace inherited DOI only if the annotation comment explicitly provides (doi)
  if (parsed.doi) {
    if (isFieldValidForType("DOI", section.itemTypeID)) {
      section.setField("DOI", parsed.doi);
    } else {
      const currentExtra = String(section.getField("extra") || "").trim();
      const doiLine = `DOI: ${parsed.doi}`;
      const updatedExtra = /^DOI:.*$/im.test(currentExtra)
        ? currentExtra.replace(/^DOI:.*$/im, doiLine)
        : currentExtra
        ? `${currentExtra}\n${doiLine}`
        : doiLine;
      section.setField("extra", updatedExtra);
    }
  }

  // Prepend chapter authors ahead of book editors/bookAuthors
  const allCreators = [...parsed.authors, ...baseCreators];
  if (allCreators.length > 0) {
    section.setCreators(allCreators);
  }

  // Add configured section tag (a brand-new item starts with no tags loaded, so do NOT call removeTag)
  if (prefs.sectionTag) {
    section.addTag(prefs.sectionTag);
  }

  // Clear citationKey if enabled and field exists on this Zotero version
  if (prefs.clearCitationKey && isFieldValidForType("citationKey", section.itemTypeID)) {
    try {
      section.setField("citationKey", "");
    } catch {
      // Ignore if field isn't writable
    }
  }

  // Preserve parent book's collections
  if (prefs.copyCollections && typeof topItem.getCollections === "function") {
    const colIDs: number[] = topItem.getCollections();
    for (const colID of colIDs) {
      section.addToCollection(colID);
    }
  }

  await log("builder:saveSection");
  await section.saveTx();

  // Link parent book and section as Related Items
  if (prefs.linkRelated) {
    try {
      await log("builder:linkRelated");
      topItem.addRelatedItem(section);
      section.addRelatedItem(topItem);
      await topItem.saveTx();
      await section.saveTx();
    } catch (relErr) {
      Zotero.logError(relErr);
    }
  }

  const rangeToExtract = parsed.pdfPageRange || parsed.bookPageRange;

  if (!prefs.extractPdf) {
    return {
      ok: true,
      sectionId: section.id,
      sectionTitle,
      rangeExtracted: null,
      level: "success",
      message: "Section created (PDF extraction is disabled in Settings).",
    };
  }

  if (!rangeToExtract) {
    return {
      ok: true,
      sectionId: section.id,
      sectionTitle,
      rangeExtracted: null,
      level: "warning",
      message: "Section created, but the comment did not contain a [n-m] or {n-m} page range.",
    };
  }

  if (!isNumericPdfRange(rangeToExtract)) {
    return {
      ok: true,
      sectionId: section.id,
      sectionTitle,
      rangeExtracted: null,
      level: "warning",
      message: `Section created with pages "${rangeToExtract}". Add numeric PDF pages in {n-m} to extract the PDF.`,
    };
  }

  if (!sourceAttachment || !sourceAttachment.isPDFAttachment()) {
    return {
      ok: true,
      sectionId: section.id,
      sectionTitle,
      rangeExtracted: null,
      level: "warning",
      message: "Section created, but the original PDF attachment could not be found.",
    };
  }

  await log("builder:getSourcePath");
  const sourcePath: string | null = await sourceAttachment.getFilePathAsync();
  if (!sourcePath || !(await IOUtils.exists(sourcePath))) {
    return {
      ok: true,
      sectionId: section.id,
      sectionTitle,
      rangeExtracted: null,
      level: "warning",
      message: "Section created, but the original PDF file does not exist on disk.",
    };
  }

  const safeTitle = sanitizeFileName(sectionTitle, 80);
  const tempDir = Zotero.getTempDirectory().path;
  const uniqueSuffix = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
  const outputPath = PathUtils.join(tempDir, `${safeTitle}-${uniqueSuffix}.pdf`);

  try {
    await log(`builder:extractPdf engine=${prefs.engine} range=${rangeToExtract}`);
    const extraction = await extractPdfPages({
      sourcePath,
      outputPath,
      range: rangeToExtract,
      title: safeTitle,
      prefs,
      rootURI,
    });

    if (!extraction.ok) {
      await log(`builder:extractFailed ${extraction.error}`);
      return {
        ok: true,
        sectionId: section.id,
        sectionTitle,
        rangeExtracted: null,
        engineUsed: extraction.engineUsed,
        level: "error",
        message: `Section created, but PDF extraction failed: ${extraction.error}`,
      };
    }

    await log("builder:importFromFile");
    await Zotero.Attachments.importFromFile({
      file: outputPath,
      parentItemID: section.id,
      title: safeTitle,
    });

    const engineLabel = extraction.engineUsed === "pdf-lib" ? "pdf-lib" : "qpdf";
    const baseMsg = `Success: Book section created with extracted PDF (${rangeToExtract}, ${engineLabel})`;
    return {
      ok: true,
      sectionId: section.id,
      sectionTitle,
      rangeExtracted: rangeToExtract,
      engineUsed: extraction.engineUsed,
      level: extraction.warning ? "warning" : "success",
      message: extraction.warning ? `${baseMsg}. ${extraction.warning}` : baseMsg,
    };
  } catch (err) {
    Zotero.logError(err);
    return {
      ok: true,
      sectionId: section.id,
      sectionTitle,
      rangeExtracted: null,
      level: "error",
      message: `Section created, but importing the PDF failed: ${
        err instanceof Error ? err.message : String(err)
      }`,
    };
  } finally {
    await removeTempFileIfExists(outputPath);
  }
}
