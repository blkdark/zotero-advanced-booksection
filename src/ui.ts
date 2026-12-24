import { PLUGIN_ID, getPrefs } from "./prefs.js";
import { createBookSectionFromAnnotation } from "./sectionBuilder.js";
import type { SectionProcessResult } from "./types.js";

const ITEM_MENU_ID = "abs-itemmenu-create-section";
const MENU_LABEL = "Create Book Section (Extracted PDF)";
const PROGRESS_HEADLINE = "Advanced Book Section";

async function traceStep(step: string, reset = false): Promise<void> {
  try {
    Zotero.debug(`[AdvancedBookSection] ${step}`);
    const logPath = PathUtils.join(Zotero.getTempDirectory().path, "abs-last-run.log");
    const line = `${new Date().toISOString()} ${step}\n`;
    await IOUtils.writeUTF8(logPath, line, {
      mode: reset ? "overwrite" : "appendOrCreate",
    });
  } catch {
    // Non-fatal diagnostic logging
  }
}

function scheduleOnMainWindow(fn: () => void): void {
  const mainWin = Zotero.getMainWindow?.();
  if (mainWin && typeof mainWin.setTimeout === "function") {
    mainWin.setTimeout(fn, 0);
    return;
  }
  setTimeout(fn, 0);
}

function resolveAnnotationItemsFromEvent(event: any): any[] {
  const { reader, params } = event || {};
  const ids: Array<number | string> = Array.isArray(params?.ids) ? params.ids : [];
  const items: any[] = [];
  const libraryID =
    typeof reader?.libraryID === "number"
      ? reader.libraryID
      : typeof Zotero.Libraries?.userLibraryID === "number"
      ? Zotero.Libraries.userLibraryID
      : 1;

  for (const id of ids) {
    let item = null;
    try {
      if (typeof id === "number") {
        item = Zotero.Items.get(id);
      } else if (typeof id === "string") {
        item = Zotero.Items.getByLibraryAndKey(libraryID, id);
      }
    } catch {
      // Ignore lookup error
    }
    if (item && item.isAnnotation && item.isAnnotation()) {
      items.push(item);
    }
  }

  return items;
}

function getSelectedAnnotationItems(win: Window): any[] {
  try {
    const zoteroPane = (win as any).ZoteroPane || Zotero.getActiveZoteroPane?.();
    if (!zoteroPane || typeof zoteroPane.getSelectedItems !== "function") return [];
    const selected: any[] = zoteroPane.getSelectedItems() || [];
    return selected.filter((item) => item && item.isAnnotation && item.isAnnotation());
  } catch {
    return [];
  }
}

export async function processAnnotations(
  annotations: any[],
  rootURI: string
): Promise<SectionProcessResult[]> {
  if (!annotations || annotations.length === 0) {
    return [];
  }

  await traceStep(`processAnnotations:start count=${annotations.length}`, true);

  const prefs = getPrefs();
  await traceStep(`prefs engine=${prefs.engine} extractPdf=${prefs.extractPdf}`);

  const results: SectionProcessResult[] = [];

  // Create book sections first BEFORE opening any ProgressWindow dialog
  // so no cross-group/window assertion can interrupt the DB operation.
  for (let i = 0; i < annotations.length; i++) {
    const annotation = annotations[i];
    await traceStep(`annotation:${i + 1}:start`);
    try {
      const res = await createBookSectionFromAnnotation(annotation, prefs, rootURI, traceStep);
      results.push(res);
      await traceStep(`annotation:${i + 1}:done level=${res.level}`);
    } catch (err) {
      Zotero.logError(err);
      await traceStep(
        `annotation:${i + 1}:error ${err instanceof Error ? err.message : String(err)}`
      );
      results.push({
        ok: false,
        sectionTitle: "",
        rangeExtracted: null,
        level: "error",
        message: `Unexpected error: ${err instanceof Error ? err.message : String(err)}`,
      });
    }
  }

  // Show summary toast in Zotero ProgressWindow using native itemType icon key
  const successCount = results.filter((r) => r.level === "success").length;
  const warningCount = results.filter((r) => r.level === "warning").length;
  const errorCount = results.filter((r) => r.level === "error").length;

  let finalText = "";
  if (results.length === 1) {
    finalText = results[0].message;
  } else {
    finalText = `Done: ${successCount} succeeded, ${warningCount} warning(s), ${errorCount} error(s).`;
    const firstIssue = results.find((r) => r.level !== "success");
    if (firstIssue) {
      finalText += ` ${firstIssue.message}`;
    }
  }

  try {
    await traceStep("progressWindow:show");
    const win = Zotero.getMainWindow?.();
    const progressWin = new Zotero.ProgressWindow({ window: win });
    progressWin.changeHeadline(PROGRESS_HEADLINE);
    const itemProgress = new progressWin.ItemProgress("bookSection", finalText);
    progressWin.show();
    itemProgress.setProgress(100);
    if (errorCount > 0 && successCount === 0 && warningCount === 0) {
      itemProgress.setError?.();
    }
    const closeDelay = errorCount > 0 || warningCount > 0 ? 7000 : 4500;
    progressWin.startCloseTimer(closeDelay);
    await traceStep("progressWindow:shown");
  } catch (pwErr) {
    Zotero.logError(pwErr);
    await traceStep(
      `progressWindow:error ${pwErr instanceof Error ? pwErr.message : String(pwErr)}`
    );
  }

  return results;
}

export class UIManager {
  private rootURI: string;
  private readerHandler: ((event: any) => void) | null = null;
  private popupHandlers = new WeakMap<Window, () => void>();

  constructor(rootURI: string) {
    this.rootURI = rootURI;
  }

  registerReaderHooks(): void {
    if (!Zotero.Reader || typeof Zotero.Reader.registerEventListener !== "function") {
      return;
    }

    this.readerHandler = (event: any) => {
      const items = resolveAnnotationItemsFromEvent(event);
      if (items.length === 0) return;

      const label =
        items.length > 1
          ? `Create ${items.length} Book Sections (Extracted PDF)`
          : MENU_LABEL;

      event.append({
        label,
        onCommand: () => {
          // Escape reader menu command stack onto the main window's event turn
          scheduleOnMainWindow(() => {
            void processAnnotations(items, this.rootURI);
          });
        },
      });
    };

    Zotero.Reader.registerEventListener(
      "createAnnotationContextMenu",
      this.readerHandler,
      PLUGIN_ID
    );
  }

  unregisterReaderHooks(): void {
    if (
      this.readerHandler &&
      Zotero.Reader &&
      typeof Zotero.Reader.unregisterEventListener === "function"
    ) {
      try {
        Zotero.Reader.unregisterEventListener("createAnnotationContextMenu", this.readerHandler);
      } catch {
        // Ignore if already unregistered
      }
    }
    this.readerHandler = null;
  }

  attachToWindow(win: Window): void {
    const doc = win.document;
    const itemMenu = doc.getElementById("zotero-itemmenu");
    if (!itemMenu) return;

    // Avoid duplicate insertion
    if (doc.getElementById(ITEM_MENU_ID)) return;

    const menuItem = (doc as any).createXULElement
      ? (doc as any).createXULElement("menuitem")
      : doc.createElementNS(
          "http://www.mozilla.org/keymaster/gatekeeper/there.is.only.xul",
          "menuitem"
        );
    menuItem.id = ITEM_MENU_ID;
    menuItem.setAttribute("label", MENU_LABEL);
    menuItem.setAttribute("class", "menuitem-iconic");
    menuItem.setAttribute("image", `${this.rootURI}content/icons/icon.svg`);
    menuItem.hidden = true;

    menuItem.addEventListener("command", () => {
      const annotations = getSelectedAnnotationItems(win);
      if (annotations.length > 0) {
        scheduleOnMainWindow(() => {
          void processAnnotations(annotations, this.rootURI);
        });
      }
    });

    itemMenu.appendChild(menuItem);

    const onPopupShowing = () => {
      const annotations = getSelectedAnnotationItems(win);
      menuItem.hidden = annotations.length === 0;
      if (annotations.length > 1) {
        menuItem.setAttribute(
          "label",
          `Create ${annotations.length} Book Sections (Extracted PDF)`
        );
      } else {
        menuItem.setAttribute("label", MENU_LABEL);
      }
    };

    itemMenu.addEventListener("popupshowing", onPopupShowing);
    this.popupHandlers.set(win, onPopupShowing);
  }

  detachFromWindow(win: Window): void {
    const doc = win.document;
    const itemMenu = doc.getElementById("zotero-itemmenu");
    const onPopupShowing = this.popupHandlers.get(win);
    if (itemMenu && onPopupShowing) {
      itemMenu.removeEventListener("popupshowing", onPopupShowing);
      this.popupHandlers.delete(win);
    }

    const menuItem = doc.getElementById(ITEM_MENU_ID);
    if (menuItem && menuItem.parentNode) {
      menuItem.parentNode.removeChild(menuItem);
    }
  }
}
