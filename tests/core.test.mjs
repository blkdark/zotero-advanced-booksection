import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";
import { PDFDocument } from "pdf-lib";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");

let parser;
let pdfLibEngine;

before(async () => {
  const parserBundle = await esbuild.build({
    entryPoints: [path.join(rootDir, "src", "parser.ts")],
    bundle: true,
    write: false,
    format: "esm",
    platform: "node",
    target: "es2022",
  });
  const parserUrl = `data:text/javascript;base64,${Buffer.from(
    parserBundle.outputFiles[0].text
  ).toString("base64")}`;
  parser = await import(parserUrl);

  const engineBundle = await esbuild.build({
    entryPoints: [path.join(rootDir, "src", "pdfLibEngine.ts")],
    bundle: true,
    write: false,
    format: "esm",
    platform: "node",
    target: "es2022",
  });
  const engineUrl = `data:text/javascript;base64,${Buffer.from(
    engineBundle.outputFiles[0].text
  ).toString("base64")}`;
  pdfLibEngine = await import(engineUrl);
});

async function createSamplePdf(pageCount) {
  const doc = await PDFDocument.create();
  for (let i = 1; i <= pageCount; i++) {
    const page = doc.addPage([300, 400]);
    page.drawText(`Page ${i}`, { x: 40, y: 200, size: 24 });
  }
  return await doc.save();
}

describe("parseAnnotationComment", () => {
  it("parses author, book pages and PDF pages", () => {
    const res = parser.parseAnnotationComment("García, Ana [12-35] {18-41}");
    assert.equal(res.bookPageRange, "12-35");
    assert.equal(res.pdfPageRange, "18-41");
    assert.deepEqual(res.authors, [
      { creatorType: "author", firstName: "Ana", lastName: "García", fieldMode: 0 },
    ]);
  });

  it("parses author with only book pages", () => {
    const res = parser.parseAnnotationComment("Smith, John [5-14]");
    assert.equal(res.bookPageRange, "5-14");
    assert.equal(res.pdfPageRange, null);
    assert.deepEqual(res.authors, [
      { creatorType: "author", firstName: "John", lastName: "Smith", fieldMode: 0 },
    ]);
  });

  it("parses institutional author (fieldMode 1) and single PDF page", () => {
    const res = parser.parseAnnotationComment("UNESCO {7}");
    assert.equal(res.bookPageRange, null);
    assert.equal(res.pdfPageRange, "7");
    assert.deepEqual(res.authors, [
      { creatorType: "author", firstName: "", lastName: "UNESCO", fieldMode: 1 },
    ]);
  });

  it("parses multiple authors separated by semicolon", () => {
    const res = parser.parseAnnotationComment("García, Ana; López, Juan [10-20] {15-25}");
    assert.equal(res.bookPageRange, "10-20");
    assert.equal(res.pdfPageRange, "15-25");
    assert.deepEqual(res.authors, [
      { creatorType: "author", firstName: "Ana", lastName: "García", fieldMode: 0 },
      { creatorType: "author", firstName: "Juan", lastName: "López", fieldMode: 0 },
    ]);
  });

  it("normalizes whitespace inside comma/range syntax", () => {
    const res = parser.parseAnnotationComment("Pérez, Luis [ 12 - 15 , 18 ] { 20 - 23 , 26 }");
    assert.equal(res.bookPageRange, "12-15,18");
    assert.equal(res.pdfPageRange, "20-23,26");
  });

  it("parses Roman numeral book pages with no space before braces", () => {
    const res = parser.parseAnnotationComment("Richerson, Peter J. [xv-xx]{16-21}");
    assert.equal(res.bookPageRange, "xv-xx");
    assert.equal(res.pdfPageRange, "16-21");
    assert.deepEqual(res.authors, [
      { creatorType: "author", firstName: "Peter J.", lastName: "Richerson", fieldMode: 0 },
    ]);
  });

  it("parses uppercase and mixed Roman/arabic book pages", () => {
    const res = parser.parseAnnotationComment("Autor, Test [I-XII, 1-5] {10-26}");
    assert.equal(res.bookPageRange, "I-XII,1-5");
    assert.equal(res.pdfPageRange, "10-26");
    assert.equal(res.doi, null);
  });

  it("parses chapter DOI in parentheses after braces", () => {
    const res = parser.parseAnnotationComment(
      "Richerson, Peter J. [xv-xx]{16-21} (10.1093/oxfordhb/9780198869252.013.1)"
    );
    assert.equal(res.bookPageRange, "xv-xx");
    assert.equal(res.pdfPageRange, "16-21");
    assert.equal(res.doi, "10.1093/oxfordhb/9780198869252.013.1");
    assert.deepEqual(res.authors, [
      { creatorType: "author", firstName: "Peter J.", lastName: "Richerson", fieldMode: 0 },
    ]);
  });

  it("normalizes doi URL/prefix and supports balanced parentheses inside legacy DOIs", () => {
    const resUrl = parser.parseAnnotationComment(
      "Smith, Jane [12-35]{18-41}(https://doi.org/10.1000/xyz123)"
    );
    assert.equal(resUrl.doi, "10.1000/xyz123");
    assert.deepEqual(resUrl.authors, [
      { creatorType: "author", firstName: "Jane", lastName: "Smith", fieldMode: 0 },
    ]);

    const resPrefix = parser.parseAnnotationComment(
      "Smith, Jane [12-35] {18-41} (doi:10.1000/abc.456)"
    );
    assert.equal(resPrefix.doi, "10.1000/abc.456");

    const resSici = parser.parseAnnotationComment(
      "Doe, John [1-10] {5-14} (10.1002/(SICI)1097-4679(199911)55:11<1327::AID-JCLP3>3.0.CO;2-A)"
    );
    assert.equal(
      resSici.doi,
      "10.1002/(SICI)1097-4679(199911)55:11<1327::AID-JCLP3>3.0.CO;2-A"
    );
  });

  it("does not mistake non-DOI parentheses for a DOI", () => {
    const res = parser.parseAnnotationComment("World Health Organization (WHO) [12-20] {15-23}");
    assert.equal(res.doi, null);
    assert.deepEqual(res.authors, [
      {
        creatorType: "author",
        firstName: "",
        lastName: "World Health Organization (WHO)",
        fieldMode: 1,
      },
    ]);
  });

  it("handles empty or null comments", () => {
    assert.deepEqual(parser.parseAnnotationComment(""), {
      bookPageRange: null,
      pdfPageRange: null,
      doi: null,
      authors: [],
    });
    assert.deepEqual(parser.parseAnnotationComment(null), {
      bookPageRange: null,
      pdfPageRange: null,
      doi: null,
      authors: [],
    });
  });
});

describe("toSentenceCase & isNumericPdfRange", () => {
  it("converts ALL-CAPS chapter title to sentence case", () => {
    assert.equal(
      parser.toSentenceCase("A BRIEF HISTORY OF THE STUDY OF CULTURAL EVOLUTION"),
      "A brief history of the study of cultural evolution"
    );
  });

  it("capitalizes after colon and preserves acronyms in mixed-case titles", () => {
    assert.equal(
      parser.toSentenceCase("CULTURAL EVOLUTION: A NEW APPROACH"),
      "Cultural evolution: A new approach"
    );
    assert.equal(
      parser.toSentenceCase("DNA Repair in Homo Sapiens: New Evidence"),
      "DNA repair in homo sapiens: New evidence"
    );
    assert.equal(
      parser.toSentenceCase("¿QUÉ ES LA EVOLUCIÓN?"),
      "¿Qué es la evolución?"
    );
  });

  it("distinguishes numeric PDF ranges from Roman numerals", () => {
    assert.equal(parser.isNumericPdfRange("16-21"), true);
    assert.equal(parser.isNumericPdfRange("1-3, 5, 8-z"), true);
    assert.equal(parser.isNumericPdfRange("xv-xx"), false);
    assert.equal(parser.isNumericPdfRange("i-xii, 1-5"), false);
  });
});

describe("parseExtraLines & mergeExtraLines", () => {
  it("splits multi-line text, trims whitespace, skips blanks and duplicates", () => {
    assert.deepEqual(
      parser.parseExtraLines("  tex.keywords: bookchapter \r\n\n  Status: Split  \nStatus: Split\n"),
      ["tex.keywords: bookchapter", "Status: Split"]
    );
    assert.deepEqual(parser.parseExtraLines("   \n\t  "), []);
    assert.deepEqual(parser.parseExtraLines(null), []);
  });

  it("appends only missing lines to existing Extra content", () => {
    assert.equal(
      parser.mergeExtraLines("", ["line1", "line2"]),
      "line1\nline2"
    );
    assert.equal(
      parser.mergeExtraLines("Existing: value\nline1", ["line1", "line2"]),
      "Existing: value\nline1\nline2"
    );
    assert.equal(
      parser.mergeExtraLines("Existing: value\nline1", ["line1"]),
      "Existing: value\nline1"
    );
  });
});

describe("sanitizeFileName", () => {
  it("strips illegal characters and trailing dots", () => {
    assert.equal(
      parser.sanitizeFileName('Capítulo 1: ¿Qué es "esto"?...  '),
      "Capítulo 1_ ¿Qué es _esto__"
    );
  });

  it("guards reserved Windows device names", () => {
    assert.equal(parser.sanitizeFileName("CON"), "CON_");
    assert.equal(parser.sanitizeFileName("nul"), "nul_");
  });

  it("truncates to maxLength", () => {
    const longTitle = "A".repeat(120);
    assert.equal(parser.sanitizeFileName(longTitle, 80).length, 80);
  });
});

describe("parsePageRangeToIndices", () => {
  it("expands ranges, single pages, and lists", () => {
    assert.deepEqual(parser.parsePageRangeToIndices("1-3, 5, 8-10", 10), [
      0, 1, 2, 4, 7, 8, 9,
    ]);
  });

  it("supports qpdf tokens z, r1 and reversed ranges", () => {
    assert.deepEqual(parser.parsePageRangeToIndices("8-z", 10), [7, 8, 9]);
    assert.deepEqual(parser.parsePageRangeToIndices("r2-r1", 10), [8, 9]);
    assert.deepEqual(parser.parsePageRangeToIndices("4-2", 10), [3, 2, 1]);
  });

  it("rejects out-of-bounds pages", () => {
    assert.throws(() => parser.parsePageRangeToIndices("1-15", 10), /out of range/);
    assert.throws(() => parser.parsePageRangeToIndices("0", 10), /out of range/);
  });
});

describe("PDF extraction engines", () => {
  it("extracts requested pages using bundled pdf-lib", async () => {
    const sourceBytes = await createSamplePdf(10);
    const { bytes, pageCount, totalSourcePages } = await pdfLibEngine.extractPagesFromBytes({
      sourceBytes,
      range: "2-4, 7",
      title: "Sample Chapter",
    });

    assert.equal(totalSourcePages, 10);
    assert.equal(pageCount, 4);

    const outDoc = await PDFDocument.load(bytes);
    assert.equal(outDoc.getPageCount(), 4);
    assert.equal(outDoc.getTitle(), "Sample Chapter");
  });

  it("extracts requested pages using external qpdf (if installed)", async (t) => {
    let qpdfBin = null;
    for (const candidate of ["qpdf", "C:\\Program Files\\qpdf\\bin\\qpdf.exe"]) {
      try {
        execFileSync(candidate, ["--version"], { stdio: "pipe" });
        qpdfBin = candidate;
        break;
      } catch {
        // try next
      }
    }

    if (!qpdfBin) {
      t.skip("qpdf is not installed in this environment");
      return;
    }

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "zotero-abs-test-"));
    const srcPath = path.join(tmpDir, "libro de prueba & (1).pdf");
    const outPath = path.join(tmpDir, "capitulo extraido.pdf");

    try {
      const sourceBytes = await createSamplePdf(10);
      fs.writeFileSync(srcPath, sourceBytes);

      execFileSync(qpdfBin, [srcPath, "--pages", ".", "2-4,7", "--", outPath], {
        stdio: "pipe",
      });

      assert.ok(fs.existsSync(outPath), "qpdf should generate the output file");
      const outDoc = await PDFDocument.load(fs.readFileSync(outPath));
      assert.equal(outDoc.getPageCount(), 4);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
