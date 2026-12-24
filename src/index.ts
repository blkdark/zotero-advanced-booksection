import { PLUGIN_ID, getPrefs } from "./prefs.js";
import { probeQpdf } from "./pdfExtractor.js";
import { UIManager, processAnnotations } from "./ui.js";

class AdvancedBookSectionPlugin {
  public id = PLUGIN_ID;
  public version = "1.0.0";
  public rootURI = "";
  private ui: UIManager | null = null;
  private initialized = false;

  async startup({
    id,
    version,
    rootURI,
  }: {
    id: string;
    version: string;
    rootURI: string;
  }): Promise<void> {
    if (this.initialized) return;
    this.id = id;
    this.version = version;
    this.rootURI = rootURI;
    this.initialized = true;

    Zotero.debug(`[AdvancedBookSection] Starting v${version}`);

    // Register Preferences Pane inside Zotero Settings
    try {
      await Zotero.PreferencePanes.register({
        pluginID: this.id,
        src: `${this.rootURI}content/preferences.xhtml`,
        scripts: [`${this.rootURI}content/preferences.js`],
        stylesheets: [`${this.rootURI}content/preferences.css`],
        label: "Advanced Book Section",
        image: `${this.rootURI}content/icons/icon.svg`,
      });
    } catch (err) {
      Zotero.logError(err);
    }

    // Register PDF reader context menu hooks
    this.ui = new UIManager(this.rootURI);
    this.ui.registerReaderHooks();

    // Attach to already-open main windows
    const windows: Window[] = Zotero.getMainWindows?.() || [];
    for (const win of windows) {
      this.onMainWindowLoad(win);
    }
  }

  onMainWindowLoad(win: Window): void {
    if (!this.ui) return;
    try {
      this.ui.attachToWindow(win);
    } catch (err) {
      Zotero.logError(err);
    }
  }

  onMainWindowUnload(win: Window): void {
    if (!this.ui) return;
    try {
      this.ui.detachFromWindow(win);
    } catch (err) {
      Zotero.logError(err);
    }
  }

  shutdown(): void {
    if (!this.initialized) return;

    Zotero.debug("[AdvancedBookSection] Shutting down");

    if (this.ui) {
      this.ui.unregisterReaderHooks();
      const windows: Window[] = Zotero.getMainWindows?.() || [];
      for (const win of windows) {
        this.ui.detachFromWindow(win);
      }
      this.ui = null;
    }

    try {
      Zotero.PreferencePanes.unregister?.(this.id);
    } catch {
      // Ignore if auto-unregistered
    }

    this.initialized = false;
  }

  /**
   * Public helper used by the preferences pane "Test qpdf" button.
   */
  async probeQpdf(customPath?: string) {
    return probeQpdf(customPath);
  }

  /**
   * Public helper for triggering extraction from scripts/developer console if desired.
   */
  async createFromAnnotations(annotations: any[]) {
    return processAnnotations(annotations, this.rootURI);
  }

  getPrefs() {
    return getPrefs();
  }
}

// Expose singleton on Zotero global
const instance = new AdvancedBookSectionPlugin();
Zotero.AdvancedBookSection = instance;
