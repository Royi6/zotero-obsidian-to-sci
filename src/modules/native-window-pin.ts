import { loadLocalUiSettings, saveLocalUiSettings } from "../settings/local-ui-settings";
import { zoteroPrefs } from "../settings/storage";
import { setMacNoteWindowPinned } from "./mac-note-window-pin";
import { linkWindowMinimization } from "./window-minimize-group";
import { uiText } from "../utils/ui-locale";

const installed = new Map<
  Window,
  { update(options: NotePinOptions): void; destroy(): void }
>();
let serial = 0;

const pending = new WeakMap<Window, Promise<void>>();

export function setNativeWindowPinned(
  win: Window,
  pinned: boolean,
): Promise<void> {
  const previous = pending.get(win) ?? Promise.resolve();
  const next = previous
    .catch(() => {})
    .then(() => {
      if (Zotero.isMac) return setMacNoteWindowPinned(win, pinned);
      return applyNativeWindowPin(win, pinned);
    });
  pending.set(win, next);
  const clear = () => {
    if (pending.get(win) === next) pending.delete(win);
  };
  void next.then(clear, clear);
  return next;
}

/** EWMH toggles an existing Linux window without recreating its document/editor. */
async function applyNativeWindowPin(
  win: Window,
  pinned: boolean,
): Promise<void> {
  const zotero = Zotero as any;
  if (!zotero.isLinux || typeof zotero.Utilities?.Internal?.exec !== "function")
    throw new Error(
      uiText(
        "当前环境不支持即时切换窗口置顶",
        "Live window pinning is unavailable in this environment",
      ),
    );
  if (win.closed) throw new Error(uiText("窗口已关闭", "The window is closed"));
  const doc = win.document;
  const title = doc.title;
  // Exact, unique title matching never targets another Zotero or application window.
  const marker = `${title} [zai-pin-${Date.now()}-${++serial}]`;
  doc.title = marker;
  try {
    await new Promise<void>((resolve) => win.setTimeout(resolve, 0));
    if (win.closed)
      throw new Error(uiText("窗口已关闭", "The window is closed"));
    const ok = await zotero.Utilities.Internal.exec("/usr/bin/wmctrl", [
      "-F",
      "-r",
      marker,
      "-b",
      pinned ? "add,above" : "remove,above",
    ]);
    if (ok !== true)
      throw new Error(
        uiText(
          "无法切换窗口置顶，请确认窗口管理器支持此操作",
          "The window manager could not change the window's pinned state",
        ),
      );
  } finally {
    if (!win.closed && doc.title === marker) doc.title = title;
  }
}

interface NotePinOptions {
  host?: Window;
  pinned: boolean;
  onChange(pinned: boolean): void;
}

/** Adds one button beside the native note's menus, leaving its editor untouched. */
function installNoteWindowPin(
  win: Window,
  options: NotePinOptions,
): void {
  const existing = installed.get(win);
  if (existing) {
    existing.update(options);
    return;
  }
  let current = options;
  let applied: boolean | undefined;
  let button: HTMLButtonElement | null = null;
  let toolbar: HTMLElement | null = null;
  let disposed = false;
  const unlinkMinimization = options.host
    ? linkWindowMinimization(options.host, win)
    : () => {};
  const paint = () => {
    if (!button) return;
    button.setAttribute("aria-pressed", String(applied ?? current.pinned));
    const label = (applied ?? current.pinned) ? uiText("取消置顶", "Unpin note") : uiText("置顶笔记", "Pin note");
    button.textContent = `📌 ${label}`;
    button.title = label;
    button.style.background = (applied ?? current.pinned) ? "AccentColor" : "transparent";
    button.style.color = (applied ?? current.pinned) ? "AccentColorText" : "inherit";
  };
  const apply = async (pinned: boolean, save: boolean) => {
    if (!button || button.disabled || disposed) return;
    button.disabled = true;
    try {
      await setNativeWindowPinned(win, pinned);
      if (disposed) return;
      applied = pinned;
      if (save) {
        current = { ...current, pinned };
        current.onChange(pinned);
      }
      paint();
    } catch (error) {
      if (button) button.title = String(error);
      Zotero.debug(`[zai] note-window-pin: ${String(error)}`);
    } finally {
      if (button) button.disabled = false;
    }
  };
  const attach = () => {
    if (disposed || button || win.closed) return;
    const editor = win.document.getElementById("zotero-note-editor");
    if (!editor) return;
    const doc = win.document;
    button = doc.createElementNS(
      "http://www.w3.org/1999/xhtml",
      "button",
    ) as HTMLButtonElement;
    button.id = "zai-note-window-pin";
    button.type = "button";
    button.setAttribute(
      "aria-label",
      uiText("置顶笔记窗口", "Keep note window on top"),
    );
    button.style.cssText =
      "align-self:center;margin:0 8px;padding:2px 7px;border:1px solid color-mix(in srgb, currentColor 25%, transparent);border-radius:6px;cursor:pointer;font:12px system-ui;white-space:nowrap;";
    button.addEventListener("click", () => {
      void apply(!(applied ?? current.pinned), true);
    });
    toolbar = doc.createElementNS("http://www.w3.org/1999/xhtml", "div") as HTMLElement;
    toolbar.style.cssText = "display:flex;justify-content:flex-end;padding:3px 8px;background:Canvas;color:CanvasText;";
    toolbar.append(button);
    editor.before(toolbar);
    paint();
    if (current.pinned) void apply(true, false);
  };
  const destroy = () => {
    if (disposed) return;
    disposed = true;
    unlinkMinimization();
    win.removeEventListener("load", attach);
    win.removeEventListener("unload", destroy);
    button?.remove();
    toolbar?.remove();
    if (applied && !win.closed) {
      void setNativeWindowPinned(win, false).catch(() => {});
    }
    installed.delete(win);
  };
  installed.set(win, {
    update(next) {
      current = next;
    },
    destroy,
  });
  win.addEventListener("load", attach);
  win.addEventListener("unload", destroy);
  attach();
}

let stopWatching: (() => void) | undefined;

export function watchNativeNoteWindows(): void {
  if (stopWatching) return;
  const classes = Components.classes as unknown as Record<string, {
    getService(iid: typeof Components.interfaces.nsIWindowWatcher): nsIWindowWatcher;
  }>;
  const watcher = classes["@mozilla.org/embedcomp/window-watcher;1"].getService(Components.interfaces.nsIWindowWatcher);
  const pendingLoads = new Map<Window, () => void>();

  function installIfNote(win: Window): boolean {
    const root = win.document?.documentElement;
    if (win.closed || !root || root.getAttribute("windowtype") !== "zotero:note") return false;
    const mainWindows = Zotero.getMainWindows() as Window[];
    const host = mainWindows.find((main) => main === win.opener) ?? Zotero.getMainWindow();
    if (!host || host.closed) return false;
    const prefs = zoteroPrefs();
    installNoteWindowPin(win, {
      host,
      pinned: loadLocalUiSettings(prefs).noteWindowPinned,
      onChange(pinned) {
        saveLocalUiSettings(prefs, { ...loadLocalUiSettings(prefs), noteWindowPinned: pinned });
      },
    });
    return true;
  }

  function watch(win: Window): void {
    if (pendingLoads.has(win) || installIfNote(win)) return;
    // The initial about:blank document can unload before note.xhtml does.
    // Keep listening for the real chrome document until the window closes.
    const clear = () => {
      win.removeEventListener("load", loaded, true);
      pendingLoads.delete(win);
    };
    const loaded = (event: Event) => {
      if (event.target !== win.document) return;
      if (installIfNote(win) || win.document.documentURI !== "about:blank") clear();
    };
    pendingLoads.set(win, clear);
    win.addEventListener("load", loaded, true);
  }

  const observer = {
    observe(subject: nsISupports, topic: string) {
      const win = subject as unknown as Window;
      if (topic === "domwindowopened") watch(win);
      else if (topic === "domwindowclosed") pendingLoads.get(win)?.();
    },
  };
  watcher.registerNotification(observer);

  // Notes that were already open when the add-on was enabled.
  const windows = watcher.getWindowEnumerator();
  while (windows.hasMoreElements()) {
    const win = windows.getNext() as unknown as Window;
    if (!installIfNote(win) && win.document?.readyState !== "complete") watch(win);
  }
  stopWatching = () => {
    watcher.unregisterNotification(observer);
    for (const clear of pendingLoads.values()) clear();
    for (const entry of [...installed.values()]) entry.destroy();
  };
}

export function stopWatchingNativeNoteWindows(): void {
  stopWatching?.();
  stopWatching = undefined;
}
