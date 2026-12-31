import type { CreatorData, ParsedAnnotationComment } from "./types.js";

/**
 * Matches book page range in square brackets:
 * arabic digits, Roman numerals (e.g. [xv-xx], [i-xii]), or mixed lists (e.g. [xv-xx, 1-10]).
 */
const BOOK_PAGE_REGEX =
  /\[\s*(?:[ivxlcdm]+|[0-9]+)(?:\s*-\s*(?:[ivxlcdm]+|[0-9]+))?(?:\s*,\s*(?:[ivxlcdm]+|[0-9]+)(?:\s*-\s*(?:[ivxlcdm]+|[0-9]+))?)*\s*\]/i;

const BOOK_PAGE_CAPTURE_REGEX =
  /\[\s*((?:[ivxlcdm]+|[0-9]+)(?:\s*-\s*(?:[ivxlcdm]+|[0-9]+))?(?:\s*,\s*(?:[ivxlcdm]+|[0-9]+)(?:\s*-\s*(?:[ivxlcdm]+|[0-9]+))?)*)\s*\]/i;

/**
 * Matches PDF page range in curly braces, e.g. {15}, {15-38}, {15-20, 22}, or qpdf syntax like {15-z}.
 */
const PDF_PAGE_CAPTURE_REGEX =
  /\{\s*((?:r?[0-9]+|z)(?:\s*-\s*(?:r?[0-9]+|z))?(?:\s*,\s*(?:r?[0-9]+|z)(?:\s*-\s*(?:r?[0-9]+|z))?)*)\s*\}/i;

/**
 * Checks whether a page range uses numeric/qpdf-extractable syntax (not Roman numerals).
 */
export function isNumericPdfRange(range: string | null | undefined): boolean {
  if (!range || !range.trim()) return false;
  return /^(?:r?[0-9]+|z)(?:-(?:r?[0-9]+|z))?(?:,(?:r?[0-9]+|z)(?:-(?:r?[0-9]+|z))?)*$/i.test(
    normalizePageRange(range)
  );
}

/**
 * Converts a chapter title to sentence case (preserving first letter after ": ", ". ", "? ", "! ").
 * For mixed-case titles, keeps all-caps acronyms (2+ letters like DNA, UNESCO, USA).
 * For ALL-CAPS titles (common in PDF highlights), lowercases everything except sentence/subtitle starts.
 */
export function toSentenceCase(raw: string | null | undefined): string {
  if (!raw) return "";
  const trimmed = raw.trim().replace(/\s+/g, " ");
  if (!trimmed) return "";

  const isAllCaps = trimmed === trimmed.toLocaleUpperCase() && trimmed !== trimmed.toLocaleLowerCase();

  const lower = isAllCaps
    ? trimmed.toLocaleLowerCase()
    : trimmed
        .split(/(\s+)/)
        .map((token) => {
          // Preserve likely acronyms (2+ uppercase letters) when source is mixed-case
          const lettersOnly = token.replace(/[^A-Za-zÀ-ÖØ-öø-ÿ]/g, "");
          if (lettersOnly.length >= 2 && lettersOnly === lettersOnly.toUpperCase()) {
            return token;
          }
          return token.toLocaleLowerCase();
        })
        .join("");

  // Capitalize first letter of the string and first letter after ":", ".", "?", "!" followed by whitespace
  let result = "";
  let shouldCapitalize = true;

  for (let i = 0; i < lower.length; i++) {
    const ch = lower[i];
    const isLetter = ch.toLocaleLowerCase() !== ch.toLocaleUpperCase();

    if (shouldCapitalize && isLetter) {
      result += ch.toLocaleUpperCase();
      shouldCapitalize = false;
      continue;
    }

    result += ch;

    if (ch === ":" || ch === "?" || ch === "!" || ch === ".") {
      // Only capitalize the next letter if followed by whitespace
      if (i + 1 < lower.length && /\s/.test(lower[i + 1])) {
        shouldCapitalize = true;
      }
    }
  }

  return result;
}

/**
 * Normalizes whitespace inside a page range expression (e.g. "10 - 15 , 20" -> "10-15,20").
 */
export function normalizePageRange(raw: string): string {
  return raw
    .trim()
    .replace(/\s*-\s*/g, "-")
    .replace(/\s*,\s*/g, ",")
    .replace(/\s+/g, "");
}

const DOI_PREFIX_REGEX = /^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)/i;

/**
 * Normalizes a DOI string by stripping optional URL / "doi:" prefixes and whitespace.
 */
export function normalizeDoi(raw: string): string {
  return raw.trim().replace(DOI_PREFIX_REGEX, "").trim();
}

/**
 * Extracts a parenthesized DOI such as "(10.1000/xyz123)", "(https://doi.org/10.1000/xyz123)",
 * or "(doi:10.1000/xyz123)", supporting balanced parentheses inside legacy DOIs (e.g. SICI).
 * Returns the normalized DOI and the comment with that parenthesized segment removed.
 */
function extractParenthesizedDoi(text: string): { doi: string | null; remaining: string } {
  const startRegex = /\(\s*(?:(?:https?:\/\/(?:dx\.)?doi\.org\/)|doi:\s*)?10\.\d{4,9}\//gi;
  let match: RegExpExecArray | null;

  while ((match = startRegex.exec(text)) !== null) {
    const startIdx = match.index;
    let depth = 0;
    let endIdx = -1;

    for (let i = startIdx; i < text.length; i++) {
      const ch = text[i];
      if (ch === "(") {
        depth++;
      } else if (ch === ")") {
        depth--;
        if (depth === 0) {
          endIdx = i;
          break;
        }
      }
    }

    if (endIdx !== -1) {
      const inner = text.slice(startIdx + 1, endIdx).trim();
      const normalized = normalizeDoi(inner);
      if (/^10\.\d{4,9}\/\S+$/i.test(normalized)) {
        const before = text.slice(0, startIdx).trimEnd();
        const after = text.slice(endIdx + 1).trimStart();
        const remaining = [before, after].filter((part) => part.length > 0).join(" ");
        return { doi: normalized, remaining };
      }
    }
  }

  return { doi: null, remaining: text };
}

/**
 * Parses an annotation comment into book pages, PDF extraction pages, optional chapter DOI, and author(s).
 *
 * Supported formats:
 *   "LastName01, FirstName01; LastName02, FirstName02 [12-35] {18-41} (10.1000/xyz123)"
 *   "LastName01, FirstName01; LastName02, FirstName02 [12-35] {18-41}"
 *   "LastName, FirstName [12-35]"
 *   "LastName, FirstName [xv-xx]{16-21} (10.1093/oxfordhb/9780198869252.013.1)"
 *   "LastName, FirstName {18-41}"
 *   "Organization [12]"
 */
export function parseAnnotationComment(rawComment: string | null | undefined): ParsedAnnotationComment {
  const result: ParsedAnnotationComment = {
    bookPageRange: null,
    pdfPageRange: null,
    doi: null,
    authors: [],
  };

  if (!rawComment || !rawComment.trim()) {
    return result;
  }

  let commentText = rawComment.trim();

  // 1. Optional chapter DOI in parentheses (e.g. (10.1000/xyz123), usually after {...})
  // Extract before page ranges / authors so it never leaks into creator names.
  const doiExtracted = extractParenthesizedDoi(commentText);
  if (doiExtracted.doi) {
    result.doi = doiExtracted.doi;
    commentText = doiExtracted.remaining.trim();
  }

  // 2. Book pages [n-m] or [xv-xx]
  const bookMatch = commentText.match(BOOK_PAGE_CAPTURE_REGEX);
  if (bookMatch) {
    result.bookPageRange = normalizePageRange(bookMatch[1]);
    commentText = commentText.replace(BOOK_PAGE_REGEX, "").trim();
  }

  // 3. Real PDF pages {n-m} or {n}
  const pdfMatch = commentText.match(PDF_PAGE_CAPTURE_REGEX);
  if (pdfMatch) {
    result.pdfPageRange = normalizePageRange(pdfMatch[1]);
    commentText = commentText.replace(PDF_PAGE_CAPTURE_REGEX, "").trim();
  }

  // 4. Author(s) (supports single author or multiple separated by ";")
  if (commentText) {
    const authorEntries = commentText
      .split(";")
      .map((entry) => entry.trim())
      .filter((entry) => entry.length > 0);

    for (const entry of authorEntries) {
      const parts = entry.split(",");
      const lastName = (parts[0] || "").trim();
      const firstName = parts.length >= 2 ? parts.slice(1).join(",").trim() : "";

      if (lastName || firstName) {
        result.authors.push({
          creatorType: "author",
          firstName,
          lastName: lastName || "Unknown Author",
          fieldMode: firstName ? 0 : 1,
        });
      }
    }
  }

  return result;
}

/**
 * Sanitizes a section title into a safe Windows/macOS/Linux PDF filename (without .pdf).
 */
export function sanitizeFileName(rawTitle: string | null | undefined, maxLength = 80): string {
  const fallback = "Extracted_Chapter";
  if (!rawTitle || !rawTitle.trim()) return fallback;

  const cleaned = rawTitle
    .replace(/[\u0000-\u001F\u007F]/g, "")
    .replace(/[\\/:*?"<>|]/g, "_")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLength)
    .replace(/[.\s]+$/g, "")
    .trim();

  if (!cleaned) return fallback;

  // Avoid Windows reserved device names (CON, PRN, AUX, NUL, COM1-9, LPT1-9)
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(cleaned)) {
    return `${cleaned}_`;
  }

  return cleaned;
}

/**
 * Resolves a single qpdf-style page endpoint token ("1", "z", "r1") to a 1-based page number.
 */
function resolvePageToken(token: string, totalPages: number): number {
  const lower = token.trim().toLowerCase();
  if (lower === "z") return totalPages;
  if (lower.startsWith("r")) {
    const offset = Number.parseInt(lower.slice(1), 10);
    if (!Number.isFinite(offset) || offset < 1) {
      throw new Error(`Invalid reverse page number: "${token}"`);
    }
    const resolved = totalPages - offset + 1;
    if (resolved < 1 || resolved > totalPages) {
      throw new Error(`Page "${token}" (page ${resolved}) is out of range (1-${totalPages}).`);
    }
    return resolved;
  }

  if (!/^[0-9]+$/.test(lower)) {
    throw new Error(`Invalid page number: "${token}"`);
  }
  const num = Number.parseInt(lower, 10);
  if (num < 1 || num > totalPages) {
    throw new Error(`Page ${num} is out of range (PDF has ${totalPages} pages).`);
  }
  return num;
}

/**
 * Converts a page range expression (e.g. "1-3,5,8-10", "5-z", "10-8") into 0-based page indices.
 */
export function parsePageRangeToIndices(rangeExpr: string, totalPages: number): number[] {
  if (!Number.isFinite(totalPages) || totalPages < 1) {
    throw new Error("The PDF contains no valid pages.");
  }

  const normalized = normalizePageRange(rangeExpr);
  if (!normalized) {
    throw new Error("Page range is empty.");
  }

  const parts = normalized.split(",");
  const indices: number[] = [];

  for (const part of parts) {
    if (!part) {
      throw new Error(`Empty segment in page range: "${rangeExpr}"`);
    }

    const bounds = part.split("-");
    if (bounds.length === 1) {
      const page = resolvePageToken(bounds[0], totalPages);
      indices.push(page - 1);
    } else if (bounds.length === 2) {
      const start = resolvePageToken(bounds[0], totalPages);
      const end = resolvePageToken(bounds[1], totalPages);
      const step = start <= end ? 1 : -1;
      for (let p = start; step > 0 ? p <= end : p >= end; p += step) {
        indices.push(p - 1);
      }
    } else {
      throw new Error(`Invalid range: "${part}" in "${rangeExpr}"`);
    }
  }

  if (indices.length === 0) {
    throw new Error(`No pages matched range "${rangeExpr}".`);
  }

  return indices;
}

/**
 * Splits a multi-line Extra text setting into trimmed non-empty lines (deduplicated).
 */
export function parseExtraLines(raw: string | null | undefined): string[] {
  if (!raw || !raw.trim()) return [];
  const seen = new Set<string>();
  const lines: string[] = [];

  for (const rawLine of raw.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    lines.push(trimmed);
  }

  return lines;
}

/**
 * Appends any missing lines from `linesToAdd` to an existing Zotero Extra field value.
 * Returns `existingExtra` unchanged when every line is already present.
 */
export function mergeExtraLines(
  existingExtra: string | null | undefined,
  linesToAdd: string[]
): string {
  const base = existingExtra ?? "";
  const existingSet = new Set(
    base
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0)
  );

  const missing: string[] = [];
  for (const rawLine of linesToAdd) {
    const trimmed = rawLine.trim();
    if (!trimmed || existingSet.has(trimmed)) continue;
    existingSet.add(trimmed);
    missing.push(trimmed);
  }

  if (missing.length === 0) {
    return base;
  }

  const trimmedBase = base.trimEnd();
  return trimmedBase ? `${trimmedBase}\n${missing.join("\n")}` : missing.join("\n");
}
