/* global Zotero, ChromeUtils, Components */

var ABS_Preferences = {
  PREF_BRANCH: "extensions.advanced-booksection.",
  _initialized: false,

  TEXT_PREFS: [
    { id: "abs-qpdf-path", key: "qpdfPath" },
    { id: "abs-parent-tag", key: "parentTag" },
    { id: "abs-parent-extra", key: "parentExtraLines" },
    { id: "abs-section-tag", key: "sectionTag" },
    { id: "abs-remove-tags", key: "removeTags" },
  ],

  init() {
    if (this._initialized) return;
    const root = document.getElementById("abs-prefs");
    if (!root) return;
    this._initialized = true;

    // Bind buttons via addEventListener (inline oncommand cannot see Cu.Sandbox pane.scope in Zotero 10)
    const browseBtn = document.getElementById("abs-qpdf-browse");
    if (browseBtn) {
      browseBtn.addEventListener("command", () => {
        void this.browseQpdf();
      });
    }

    const testBtn = document.getElementById("abs-qpdf-test");
    if (testBtn) {
      testBtn.addEventListener("command", () => {
        void this.testQpdf();
      });
    }

    // Sync text inputs explicitly for maximum compatibility across Zotero 7-10
    for (const { id, key } of this.TEXT_PREFS) {
      const input = document.getElementById(id);
      if (!input) continue;
      const prefKey = this.PREF_BRANCH + key;
      const current = Zotero.Prefs.get(prefKey, true);
      if (typeof current === "string") {
        input.value = current;
      }
      input.addEventListener("input", () => {
        Zotero.Prefs.set(prefKey, input.value, true);
      });
      input.addEventListener("change", () => {
        Zotero.Prefs.set(prefKey, input.value, true);
      });
    }

    // Sync engine radiogroup explicitly
    const engineGroup = document.getElementById("abs-engine-group");
    if (engineGroup) {
      const currentEngine = Zotero.Prefs.get(this.PREF_BRANCH + "engine", true) || "qpdf";
      engineGroup.value = currentEngine;
      engineGroup.addEventListener("command", () => {
        const selected = engineGroup.value || "qpdf";
        Zotero.Prefs.set(this.PREF_BRANCH + "engine", selected, true);
        this.updateEngineUI(selected);
      });
      this.updateEngineUI(currentEngine);
    } else {
      this.updateEngineUI();
    }

    // Re-sync after Zotero finishes its own post-insert initialization
    root.addEventListener(
      "load",
      () => {
        this.syncFromPrefs();
      },
      { once: true }
    );
  },

  syncFromPrefs() {
    for (const { id, key } of this.TEXT_PREFS) {
      const input = document.getElementById(id);
      if (!input) continue;
      const current = Zotero.Prefs.get(this.PREF_BRANCH + key, true);
      if (typeof current === "string") {
        input.value = current;
      }
    }
    const engineGroup = document.getElementById("abs-engine-group");
    const currentEngine = Zotero.Prefs.get(this.PREF_BRANCH + "engine", true) || "qpdf";
    if (engineGroup) {
      engineGroup.value = currentEngine;
    }
    this.updateEngineUI(currentEngine);
  },

  updateEngineUI(engineOverride) {
    const engine =
      engineOverride || Zotero.Prefs.get(this.PREF_BRANCH + "engine", true) || "qpdf";
    const isQpdf = engine === "qpdf";

    const qpdfBlock = document.getElementById("abs-qpdf-options");
    const pathInput = document.getElementById("abs-qpdf-path");
    const browseBtn = document.getElementById("abs-qpdf-browse");
    const testBtn = document.getElementById("abs-qpdf-test");
    const fallbackBox = document.getElementById("abs-fallback-pdflib");

    if (qpdfBlock) {
      qpdfBlock.classList.toggle("abs-disabled", !isQpdf);
    }
    if (pathInput) pathInput.disabled = !isQpdf;
    if (browseBtn) browseBtn.disabled = !isQpdf;
    if (testBtn) testBtn.disabled = !isQpdf;
    if (fallbackBox) fallbackBox.disabled = !isQpdf;
  },

  setStatus(text, kind) {
    const el = document.getElementById("abs-qpdf-status");
    if (!el) return;
    el.textContent = text;
    el.className = `abs-status abs-${kind || "info"}`;
  },

  async browseQpdf() {
    try {
      let chosenPath = null;

      // Primary: Zotero's native FilePicker ES module (handles browsingContext cleanly in Zotero 7-10)
      try {
        const { FilePicker } = ChromeUtils.importESModule(
          "chrome://zotero/content/modules/filePicker.mjs"
        );
        const fp = new FilePicker();
        fp.init(window, "Select qpdf executable", fp.modeOpen);
        if (Zotero.isWin) {
          fp.appendFilter("qpdf executable (*.exe)", "qpdf.exe;*.exe");
        }
        fp.appendFilters(fp.filterAll);

        const rv = await fp.show();
        if (rv === fp.returnOK && fp.file) {
          chosenPath = typeof fp.file === "string" ? fp.file : fp.file.path;
        }
      } catch (modErr) {
        Zotero.debug(`[AdvancedBookSection] FilePicker ESM fallback: ${modErr}`);
        // Fallback: direct nsIFilePicker with browsingContext for Gecko 127+ / Zotero 8-10
        const fp = Components.classes["@mozilla.org/filepicker;1"].createInstance(
          Components.interfaces.nsIFilePicker
        );
        const parent = window.browsingContext || window;
        fp.init(
          parent,
          "Select qpdf executable",
          Components.interfaces.nsIFilePicker.modeOpen
        );
        if (Zotero.isWin) {
          fp.appendFilter("qpdf executable (*.exe)", "qpdf.exe;*.exe");
        }
        fp.appendFilters(Components.interfaces.nsIFilePicker.filterAll);

        const rv = await new Promise((resolve) => fp.open(resolve));
        if (rv === Components.interfaces.nsIFilePicker.returnOK && fp.file) {
          chosenPath = fp.file.path;
        }
      }

      if (chosenPath) {
        Zotero.Prefs.set(this.PREF_BRANCH + "qpdfPath", chosenPath, true);
        const pathInput = document.getElementById("abs-qpdf-path");
        if (pathInput) {
          pathInput.value = chosenPath;
        }
        await this.testQpdf();
      }
    } catch (err) {
      Zotero.logError(err);
      this.setStatus(`Could not open file picker: ${err.message || err}`, "error");
    }
  },

  async testQpdf() {
    const pathInput = document.getElementById("abs-qpdf-path");
    const customPath = pathInput ? pathInput.value.trim() : "";

    this.setStatus("Checking qpdf...", "info");

    try {
      if (
        !Zotero.AdvancedBookSection ||
        typeof Zotero.AdvancedBookSection.probeQpdf !== "function"
      ) {
        this.setStatus("Plugin is not initialized yet.", "error");
        return;
      }

      const result = await Zotero.AdvancedBookSection.probeQpdf(customPath);
      if (result.ok) {
        const origin = result.source === "custom" ? "custom path" : "auto-detected";
        this.setStatus(`OK (${origin}): ${result.version} — ${result.executable}`, "ok");
      } else {
        this.setStatus(result.error || "Could not run qpdf.", "error");
      }
    } catch (err) {
      Zotero.logError(err);
      this.setStatus(`Error checking qpdf: ${err.message || err}`, "error");
    }
  },
};

// In Zotero 10, pane scripts run in Cu.Sandbox BEFORE the XHTML fragment is inserted into the DOM,
// and the synthetic 'load' event dispatched on #abs-prefs does not bubble to window.
if (document.getElementById("abs-prefs")) {
  ABS_Preferences.init();
} else {
  const observer = new MutationObserver(() => {
    if (document.getElementById("abs-prefs")) {
      observer.disconnect();
      ABS_Preferences.init();
    }
  });
  observer.observe(document.documentElement, { childList: true, subtree: true });
}
