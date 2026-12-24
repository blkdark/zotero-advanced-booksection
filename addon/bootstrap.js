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

  Services.scriptloader.loadSubScript(`${rootURI}content/scripts/plugin.js`, globalThis);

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
