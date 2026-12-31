# Zotero Advanced Book Section

A Zotero plugin (Zotero 7–11) that turns PDF annotations into **Book Section** items and automatically extracts the corresponding page range into a new attached PDF.

## Video Tutorial

[![Watch the video tutorial](assets/tutorial-preview.jpg)](https://github.com/blkdark/zotero-advanced-booksection/releases/download/v1.1.0/tutorial.mp4)

▶️ **[Watch / Download `tutorial.mp4` (4m 56s, 1920×1020, 57 MB)](https://github.com/blkdark/zotero-advanced-booksection/releases/download/v1.1.0/tutorial.mp4)**

## Features

- **Primary PDF engine — External `qpdf`:**
  - Automatically detects `qpdf` in `PATH` and common installation directories on Windows, macOS, and Linux.
  - Optional custom executable path in **Settings → Advanced Book Section**, with **Browse...** and **Test qpdf** buttons.
  - Executes `qpdf` directly (no `cmd.exe` shell wrapper), safely handling spaces, quotes, and special characters (`&`, `%`, parentheses) in file paths and titles.
  - Treats `qpdf` exit code `3` (completed with non-fatal warnings) as success.
- **Secondary PDF engine — Bundled `pdf-lib` (optional):**
  - Pure JavaScript, zero external dependencies — enable directly from Settings.
  - Optional automatic fallback to `pdf-lib` if `qpdf` is unavailable or fails.
  - Lazy-loaded only when selected or used as a fallback so Zotero startup remains fast.
- **Clean Book Section creation:**
  - Creates the `bookSection` item directly without cloning and trashing full-book PDFs.
  - Copies bibliographic fields from the parent book (`title` → `bookTitle`, volume, series, edition, place, publisher, date, ISBN, language, etc.).
  - Preserves parent creator roles accurately (`editor`, `seriesEditor`, `translator`, `contributor`, etc.) using Zotero's internal `creatorTypeID` lookup.
  - Chapter authors are always placed first, followed by book editors and other parent creators.
  - Optional conversion of parent `author` creators to `bookAuthor` (disabled by default; editors are always kept as `editor`).
  - Optional automatic **sentence case** conversion for chapter titles (enabled by default).
  - Preserves parent collections, clears `citationKey`, manages tags, optionally appends custom lines to the parent book's `Extra` field (without inheriting them into new sections), and links the book and section as **Related** items.
- **Native Zotero integration:**
  - Right-click context menu on annotations inside the **PDF Reader** sidebar/view.
  - Right-click context menu on annotations in the **main library list** (supports batch selection).
- **Automatic updates:**
  - Supports Zotero's built-in **Check for Updates** via `updates.json` hosted on GitHub.

## Annotation Comment Format

The highlighted annotation text is used as the chapter title. In the annotation comment, provide:

```text
LastName01, FirstName01; LastName02, FirstName02 [12-35] {18-41} (10.1000/xyz123)
```

- **Authors:** One author (`LastName, FirstName`), institutional author (`UNESCO`), or multiple authors separated by `;`.
- **Book pages `[...]`:** Written to the `Pages` field. Supports Arabic digits, Roman numerals, and mixed lists (e.g., `[12-35]`, `[xv-xx]{16-21}`, `[I-XII, 1-5]`).
- **PDF pages `{...}`:** Written to `Extra` as `PageExtract: [...]` and used to extract the actual pages from the PDF (e.g., `{18-41}`, `{7}`, `{10-15, 18}`, `{10-z}`).
- **Chapter DOI `(...)` *(optional)*:** Placed after `{...}` (e.g., `(10.1093/oxfordhb/9780198869252.013.1)`, `(https://doi.org/10.1000/xyz123)`, or `(doi:10.1000/xyz123)`). Saves the normalized DOI into Zotero's `DOI` field, replacing any DOI inherited from the parent book. If omitted, the parent book's inherited DOI is kept.

If `{...}` is omitted and `[...]` contains numeric pages, those pages are used for extraction. If `[...]` contains Roman numerals without `{...}`, the section is still created with the Roman page range and a warning is shown.

## Installation

1. Download the latest `zotero-advanced-booksection-*.xpi` from the [Releases](https://github.com/blkdark/zotero-advanced-booksection/releases) page.
2. In Zotero, open **Tools → Plugins**.
3. Click the gear icon → **Install Plugin From File...** and select the downloaded `.xpi`.
4. Open **Settings → Advanced Book Section** to configure your PDF engine, tags, and metadata options.

## Installing `qpdf` (Recommended)

By default, this plugin uses **[qpdf](https://qpdf.sourceforge.io/)** (a fast, open-source C++ PDF processor) to extract pages — especially recommended for large or scanned books.

- **Official website:** https://qpdf.sourceforge.io/
- **Downloads & binaries:** https://github.com/qpdf/qpdf/releases
- **Documentation:** https://qpdf.readthedocs.io/

### Windows

- Download the latest installer (`qpdf-*-msvc64.exe` or archive) from [qpdf/qpdf Releases](https://github.com/qpdf/qpdf/releases), **or** install via a package manager:
  ```powershell
  # WinGet
  winget install --id=QPDF.QPDF -e

  # Chocolatey
  choco install qpdf

  # Scoop
  scoop install qpdf
  ```
- The plugin automatically detects `qpdf.exe` in `PATH` and common locations (such as `C:\Program Files\qpdf\bin\qpdf.exe`).

### macOS

```bash
brew install qpdf
```

### Linux

```bash
# Debian / Ubuntu
sudo apt install qpdf

# Fedora
sudo dnf install qpdf

# Arch Linux
sudo pacman -S qpdf
```

After installing `qpdf`, open **Settings → Advanced Book Section** in Zotero and click **Test qpdf** to verify detection. If `qpdf` is installed in a custom directory, select it using **Browse...**.

> **No external installation needed?** You can switch the PDF extraction engine to the bundled **pdf-lib** engine (pure JavaScript) directly in **Settings → Advanced Book Section**, or enable it as an automatic fallback if `qpdf` is unavailable or fails.

## Updates

Once v1.1.0+ is installed, Zotero automatically checks for updates via:

```text
https://raw.githubusercontent.com/blkdark/zotero-advanced-booksection/main/updates.json
```

You can also trigger a manual check anytime via **Tools → Plugins → gear icon → Check for Updates**.

## Development & Building

```bash
npm install
npm run typecheck
npm test
npm run build
```

Running `npm run build` outputs:

- `dist/zotero-advanced-booksection-<version>.xpi`
- `updates.json` (with the updated `version`, GitHub Release `update_link`, and `sha256` `update_hash`)

To publish a new release:

1. Bump `version` in `package.json` and `addon/manifest.json`.
2. Run `npm run typecheck && npm test && npm run build`.
3. Commit and push the changes (including the regenerated `updates.json`).
4. Create a GitHub Release tagged `v<version>` and attach `dist/zotero-advanced-booksection-<version>.xpi`.

## License

MIT
