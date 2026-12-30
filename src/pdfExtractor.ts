import type { ExtractionResult, PluginPrefs, QpdfProbeResult } from "./types.js";

interface ProcessResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

interface PdfLibEngineGlobal {
  extractPagesFromBytes(options: {
    sourceBytes: Uint8Array;
    range: string;
    title?: string;
  }): Promise<{
    bytes: Uint8Array;
    pageCount: number;
    totalSourcePages: number;
  }>;
}

function isWindows(): boolean {
  try {
    return Boolean(Zotero.isWin);
  } catch {
    return Services?.appinfo?.OS === "WINNT";
  }
}

async function fileExists(path: string): Promise<boolean> {
  if (!path) return false;
  try {
    return await IOUtils.exists(path);
  } catch {
    return false;
  }
}

async function readStreamAll(stream: { readString?: () => Promise<string> } | null | undefined): Promise<string> {
  if (!stream || typeof stream.readString !== "function") return "";
  let out = "";
  try {
    while (true) {
      const chunk = await stream.readString();
      if (!chunk) break;
      out += chunk;
    }
  } catch {
    // Stream closed
  }
  return out;
}

/**
 * Executes a binary directly (never via cmd.exe / shell) using Subprocess.sys.mjs,
 * falling back to XPCOM nsIProcess if needed.
 */
async function runBinary(executable: string, args: string[]): Promise<ProcessResult> {
  // Method 1: Subprocess.sys.mjs (standard in modern Gecko / Zotero 7-10)
  try {
    const { Subprocess } = ChromeUtils.importESModule("resource://gre/modules/Subprocess.sys.mjs");
    const proc = await Subprocess.call({
      command: executable,
      arguments: args,
      stdout: "pipe",
      stderr: "pipe",
    });

    const [stdout, stderr, exit] = await Promise.all([
      readStreamAll(proc.stdout),
      readStreamAll(proc.stderr),
      proc.wait(),
    ]);

    return {
      exitCode: typeof exit?.exitCode === "number" ? exit.exitCode : -1,
      stdout: stdout.trim(),
      stderr: stderr.trim(),
    };
  } catch (esmErr) {
    Zotero.debug(`[AdvancedBookSection] Subprocess.sys.mjs fallback to nsIProcess: ${esmErr}`);
  }

  // Method 2: XPCOM nsIProcess direct execution (no shell)
  const file = Components.classes["@mozilla.org/file/local;1"].createInstance(
    Components.interfaces.nsIFile
  );
  file.initWithPath(executable);

  const process = Components.classes["@mozilla.org/process/util;1"].createInstance(
    Components.interfaces.nsIProcess
  );
  process.init(file);
  process.run(true, args, args.length);

  return {
    exitCode: typeof process.exitValue === "number" ? process.exitValue : -1,
    stdout: "",
    stderr: "",
  };
}

/**
 * Resolves the qpdf binary path.
 * 1. Uses customPath if provided (verifies it exists on disk).
 * 2. Otherwise searches PATH and common OS installation directories.
 */
export async function resolveQpdfExecutable(customPath?: string): Promise<{
  executable: string | null;
  source: "custom" | "auto" | "missing";
  error?: string;
}> {
  const trimmedCustom = (customPath || "").trim().replace(/^"(.*)"$/, "$1");

  if (trimmedCustom) {
    if (await fileExists(trimmedCustom)) {
      return { executable: trimmedCustom, source: "custom" };
    }
    return {
      executable: null,
      source: "missing",
      error: `Custom qpdf path does not exist: ${trimmedCustom}`,
    };
  }

  const win = isWindows();
  const exeName = win ? "qpdf.exe" : "qpdf";
  const pathSep = win ? ";" : ":";
  const candidates: string[] = [];

  // Search PATH directories directly without spawning a shell
  try {
    const envPath = Services.env.get("PATH") || "";
    for (const rawDir of envPath.split(pathSep)) {
      const dir = rawDir.trim().replace(/^"(.*)"$/, "$1");
      if (dir) {
        candidates.push(PathUtils.join(dir, exeName));
      }
    }
  } catch {
    // Ignore env read errors
  }

  if (win) {
    candidates.push(
      "C:\\Program Files\\qpdf\\bin\\qpdf.exe",
      "C:\\Program Files (x86)\\qpdf\\bin\\qpdf.exe",
      "C:\\ProgramData\\chocolatey\\bin\\qpdf.exe"
    );

    try {
      const userProfile = Services.env.get("USERPROFILE");
      if (userProfile) {
        candidates.push(PathUtils.join(userProfile, "scoop", "shims", "qpdf.exe"));
      }
    } catch {
      // Ignore
    }

    // Check versioned directories like C:\Program Files\qpdf 11.9.0\bin\qpdf.exe
    for (const progRoot of ["C:\\Program Files", "C:\\Program Files (x86)"]) {
      try {
        if (await fileExists(progRoot)) {
          const children = await IOUtils.getChildren(progRoot);
          for (const child of children) {
            const name = PathUtils.filename(child).toLowerCase();
            if (name.startsWith("qpdf")) {
              candidates.push(PathUtils.join(child, "bin", "qpdf.exe"));
            }
          }
        }
      } catch {
        // Ignore inaccessible folders
      }
    }
  } else {
    candidates.push(
      "/opt/homebrew/bin/qpdf",
      "/usr/local/bin/qpdf",
      "/opt/local/bin/qpdf",
      "/usr/bin/qpdf",
      "/snap/bin/qpdf"
    );
  }

  const seen = new Set<string>();
  for (const candidate of candidates) {
    const key = win ? candidate.toLowerCase() : candidate;
    if (seen.has(key)) continue;
    seen.add(key);
    if (await fileExists(candidate)) {
      return { executable: candidate, source: "auto" };
    }
  }

  return {
    executable: null,
    source: "missing",
    error:
      "qpdf was not found on your system. Install it, set its path in Settings, or enable the bundled pdf-lib engine.",
  };
}

/**
 * Checks whether qpdf is available and retrieves its version string.
 */
export async function probeQpdf(customPath?: string): Promise<QpdfProbeResult> {
  const found = await resolveQpdfExecutable(customPath);
  if (!found.executable) {
    return {
      ok: false,
      executable: null,
      version: null,
      source: "missing",
      error: found.error,
    };
  }

  try {
    const res = await runBinary(found.executable, ["--version"]);
    if (res.exitCode !== 0) {
      return {
        ok: false,
        executable: found.executable,
        version: null,
        source: found.source,
        error: res.stderr || `qpdf exited with code ${res.exitCode}.`,
      };
    }

    const firstLine = (res.stdout || res.stderr || "").split(/\r?\n/)[0]?.trim() || "Unknown version";
    return {
      ok: true,
      executable: found.executable,
      version: firstLine,
      source: found.source,
    };
  } catch (err) {
    return {
      ok: false,
      executable: found.executable,
      version: null,
      source: found.source,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

async function extractWithQpdf(
  sourcePath: string,
  outputPath: string,
  range: string,
  customPath: string
): Promise<ExtractionResult> {
  const found = await resolveQpdfExecutable(customPath);
  if (!found.executable) {
    return {
      ok: false,
      engineUsed: "qpdf",
      outputPath,
      error: found.error || "qpdf was not found.",
    };
  }

  const args = [sourcePath, "--pages", ".", range, "--", outputPath];
  const procRes = await runBinary(found.executable, args);

  // qpdf returns 0 on clean success, 3 on success with non-fatal warnings
  const succeeded = procRes.exitCode === 0 || procRes.exitCode === 3;
  const exists = await fileExists(outputPath);

  if (succeeded && exists) {
    const stat = await IOUtils.stat(outputPath);
    if (stat && stat.size > 0) {
      return {
        ok: true,
        engineUsed: "qpdf",
        outputPath,
        warning:
          procRes.exitCode === 3 && procRes.stderr
            ? `qpdf finished with warnings: ${procRes.stderr.split(/\r?\n/)[0]}`
            : undefined,
      };
    }
  }

  const detail = procRes.stderr || procRes.stdout || `Exit code: ${procRes.exitCode}`;
  return {
    ok: false,
    engineUsed: "qpdf",
    outputPath,
    error: `qpdf error: ${detail}`,
  };
}

function loadPdfLibEngine(rootURI: string): PdfLibEngineGlobal {
  const g = globalThis as Record<string, unknown>;
  if (!g.__ABS_PdfLibEngine) {
    const scriptUrl = `${rootURI}content/scripts/pdf-lib-engine.js`;
    // Zotero 11 (Gecko 153) requires allowUnsafeURL for jar:file: URIs (Mozilla bug 1974213)
    if (typeof Services.scriptloader.loadSubScriptWithOptions === "function") {
      Services.scriptloader.loadSubScriptWithOptions(scriptUrl, {
        target: g,
        allowUnsafeURL: true,
      });
    } else {
      Services.scriptloader.loadSubScript(scriptUrl, g);
    }
  }
  const engine = g.__ABS_PdfLibEngine as PdfLibEngineGlobal | undefined;
  if (!engine || typeof engine.extractPagesFromBytes !== "function") {
    throw new Error("Could not load bundled pdf-lib engine.");
  }
  return engine;
}

async function extractWithPdfLib(
  sourcePath: string,
  outputPath: string,
  range: string,
  title: string,
  rootURI: string
): Promise<ExtractionResult> {
  try {
    const engine = loadPdfLibEngine(rootURI);
    const sourceBytes: Uint8Array = await IOUtils.read(sourcePath);
    const { bytes } = await engine.extractPagesFromBytes({
      sourceBytes,
      range,
      title,
    });
    await IOUtils.write(outputPath, bytes);
    return {
      ok: true,
      engineUsed: "pdf-lib",
      outputPath,
    };
  } catch (err) {
    return {
      ok: false,
      engineUsed: "pdf-lib",
      outputPath,
      error: `pdf-lib error: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

export async function extractPdfPages(params: {
  sourcePath: string;
  outputPath: string;
  range: string;
  title: string;
  prefs: PluginPrefs;
  rootURI: string;
}): Promise<ExtractionResult> {
  const { sourcePath, outputPath, range, title, prefs, rootURI } = params;

  if (prefs.engine === "pdf-lib") {
    return extractWithPdfLib(sourcePath, outputPath, range, title, rootURI);
  }

  // Primary engine: external qpdf
  const qpdfResult = await extractWithQpdf(sourcePath, outputPath, range, prefs.qpdfPath);
  if (qpdfResult.ok) {
    return qpdfResult;
  }

  if (prefs.fallbackToPdfLib) {
    Zotero.debug(
      `[AdvancedBookSection] qpdf failed (${qpdfResult.error}); retrying with bundled pdf-lib.`
    );
    const fallbackResult = await extractWithPdfLib(sourcePath, outputPath, range, title, rootURI);
    if (fallbackResult.ok) {
      return {
        ...fallbackResult,
        warning: "qpdf failed; pdf-lib was used as fallback.",
      };
    }
    return {
      ok: false,
      engineUsed: "pdf-lib",
      outputPath,
      error: `${qpdfResult.error} | pdf-lib fallback failed: ${fallbackResult.error}`,
    };
  }

  return qpdfResult;
}
