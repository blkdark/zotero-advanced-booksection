import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";
import JSZip from "jszip";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const addonSrcDir = path.join(rootDir, "addon");
const buildDir = path.join(rootDir, "build");
const buildAddonDir = path.join(buildDir, "addon");
const distDir = path.join(rootDir, "dist");
const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, "package.json"), "utf8"));
const manifest = JSON.parse(fs.readFileSync(path.join(addonSrcDir, "manifest.json"), "utf8"));
const xpiName = `${pkg.name}-${pkg.version}.xpi`;
const xpiPath = path.join(distDir, xpiName);
const noZip = process.argv.includes("--no-zip");

function resetDir(dir) {
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
}

function copyDirRecursive(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyDirRecursive(srcPath, destPath);
    } else {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

function addDirToZip(zip, baseDir, currentDir = baseDir) {
  for (const entry of fs.readdirSync(currentDir, { withFileTypes: true })) {
    const fullPath = path.join(currentDir, entry.name);
    if (entry.isDirectory()) {
      addDirToZip(zip, baseDir, fullPath);
    } else {
      // XPI (ZIP) requires POSIX forward slashes
      const relPosix = path.relative(baseDir, fullPath).split(path.sep).join("/");
      zip.file(relPosix, fs.readFileSync(fullPath));
    }
  }
}

function formatKB(bytes) {
  return `${(bytes / 1024).toFixed(1)} KB`;
}

function generateUpdatesJson(xpiBuffer) {
  const addonConfig = manifest.applications?.zotero || {};
  const addonId = addonConfig.id;
  const repoUrl = (pkg.homepage || "").replace(/\/+$/, "");
  if (!addonId || !repoUrl.includes("github.com/")) {
    return;
  }

  const sha256 = crypto.createHash("sha256").update(xpiBuffer).digest("hex");
  const updateLink = `${repoUrl}/releases/download/v${manifest.version}/${xpiName}`;

  const updates = {
    addons: {
      [addonId]: {
        updates: [
          {
            version: manifest.version,
            update_link: updateLink,
            update_hash: `sha256:${sha256}`,
            applications: {
              zotero: {
                strict_min_version: addonConfig.strict_min_version || "7.0",
                strict_max_version: addonConfig.strict_max_version || "10.*",
              },
            },
          },
        ],
      },
    },
  };

  const updatesPath = path.join(rootDir, "updates.json");
  fs.writeFileSync(updatesPath, JSON.stringify(updates, null, 2) + "\n", "utf8");
  console.log(`Generated updates.json: ${updatesPath}`);
  console.log(`Update SHA-256:         ${sha256}`);
}

async function main() {
  resetDir(buildDir);
  fs.mkdirSync(distDir, { recursive: true });

  // 1. Copy static addon files
  copyDirRecursive(addonSrcDir, buildAddonDir);

  const scriptsOutDir = path.join(buildAddonDir, "content", "scripts");
  fs.mkdirSync(scriptsOutDir, { recursive: true });

  // 2. Bundle main plugin (no pdf-lib included so startup stays fast)
  const pluginOut = path.join(scriptsOutDir, "plugin.js");
  await esbuild.build({
    entryPoints: [path.join(rootDir, "src", "index.ts")],
    bundle: true,
    outfile: pluginOut,
    format: "iife",
    target: "es2022",
    platform: "browser",
    charset: "utf8",
    minify: false,
    sourcemap: false,
    logLevel: "warning",
  });

  // 3. Bundle pdf-lib extraction engine separately (lazy-loaded only when selected/fallback)
  const pdfLibOut = path.join(scriptsOutDir, "pdf-lib-engine.js");
  await esbuild.build({
    entryPoints: [path.join(rootDir, "src", "pdfLibEngine.ts")],
    bundle: true,
    outfile: pdfLibOut,
    format: "iife",
    target: "es2022",
    platform: "browser",
    charset: "utf8",
    minify: true,
    sourcemap: false,
    logLevel: "warning",
  });

  console.log(`Built plugin.js:        ${formatKB(fs.statSync(pluginOut).size)}`);
  console.log(`Built pdf-lib-engine.js: ${formatKB(fs.statSync(pdfLibOut).size)}`);

  if (!noZip) {
    const zip = new JSZip();
    addDirToZip(zip, buildAddonDir);
    const buffer = await zip.generateAsync({
      type: "nodebuffer",
      compression: "DEFLATE",
      compressionOptions: { level: 9 },
    });
    fs.writeFileSync(xpiPath, buffer);
    console.log(`Packaged XPI:           ${xpiPath} (${formatKB(buffer.length)})`);
    generateUpdatesJson(buffer);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
