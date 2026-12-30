/* global Zotero, Services, ChromeUtils */

function log(msg) {
  if (typeof Zotero !== "undefined" && Zotero.debug) {
    Zotero.debug(`[AdvancedBookSection] ${msg}`);
  }
}

function getRootURI(data) {
  if (data && data.rootURI) return data.rootURI;
  if (data && data.resourceURI && data.resourceURI.spec) return data.resourceURI.spec;
  return "";
}

function install() {}

function uninstall() {}

async function startup(data) {
  const rootURI = getRootURI(data);
  log(`Bootstrap startup (${rootURI})`);

  await Zotero.initializationPromise;

  // Zotero 11 (Gecko 153) requires allowUnsafeURL for jar:file: URIs (Mozilla bug 1974213)
  const pluginUrl = `${rootURI}content/scripts/plugin.js`;
  if (typeof Services.scriptloader.loadSubScriptWithOptions === "function") {
    Services.scriptloader.loadSubScriptWithOptions(pluginUrl, {
      target: globalThis,
      ignoreCache: true,
      allowUnsafeURL: true,
    });
  } else {
    Services.scriptloader.loadSubScript(pluginUrl, globalThis);
  }

  if (Zotero.AdvancedBookSection) {
    await Zotero.AdvancedBookSection.startup({
      id: data.id,
      version: data.version,
      rootURI,
    });
  }
}

function shutdown() {
  log("Bootstrap shutdown");
  if (typeof Zotero !== "undefined" && Zotero.AdvancedBookSection) {
    Zotero.AdvancedBookSection.shutdown();
    delete Zotero.AdvancedBookSection;
  }
}

function onMainWindowLoad({ window }) {
  if (typeof Zotero !== "undefined" && Zotero.AdvancedBookSection) {
    Zotero.AdvancedBookSection.onMainWindowLoad(window);
  }
}

function onMainWindowUnload({ window }) {
  if (typeof Zotero !== "undefined" && Zotero.AdvancedBookSection) {
    Zotero.AdvancedBookSection.onMainWindowUnload(window);
  }
}
