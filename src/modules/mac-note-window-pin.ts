interface WindowState {
  level: number;
  hidesOnDeactivate: boolean;
}

const unpinnedState = new WeakMap<Window, WindowState>();

// Raise the existing NSWindow independently. Making it a child window ties
// its AppKit geometry and ordering to the reader during interactive moves.
export function setMacNoteWindowPinned(note: Window, pinned: boolean): void {
  if (note.closed) return;
  const previous = unpinnedState.get(note);
  if (pinned === !!previous) return;

  const interfaces = Components.interfaces;
  const chrome = note as Window & { docShell: nsIDocShell };
  const owner = chrome.docShell.treeOwner.QueryInterface?.(interfaces.nsIInterfaceRequestor);
  const appWindow = owner?.getInterface(interfaces.nsIAppWindow);
  const address = appWindow?.QueryInterface?.(interfaces.nsIBaseWindow)?.nativeHandle ?? "";
  if (!/^0x[0-9a-f]+$/i.test(address) || /^0x0+$/i.test(address)) {
    throw new Error("The Zotero note window has no Cocoa handle.");
  }

  const { ctypes } = ChromeUtils.importESModule("resource://gre/modules/ctypes.sys.mjs") as { ctypes: any };
  const objc = ctypes.open("/usr/lib/libobjc.A.dylib");
  try {
    const pointer = ctypes.voidptr_t;
    const window = ctypes.cast(ctypes.uint64_t(address), pointer);
    const selector = objc.declare("sel_registerName", ctypes.default_abi, pointer, ctypes.char.ptr);
    const getLevel = objc.declare("objc_msgSend", ctypes.default_abi, ctypes.long, pointer, pointer);
    const getFlag = objc.declare("objc_msgSend", ctypes.default_abi, ctypes.bool, pointer, pointer);
    const setLevel = objc.declare("objc_msgSend", ctypes.default_abi, ctypes.void_t, pointer, pointer, ctypes.long);
    const setFlag = objc.declare("objc_msgSend", ctypes.default_abi, ctypes.void_t, pointer, pointer, ctypes.bool);
    const level = selector("level");
    const hidesOnDeactivate = selector("hidesOnDeactivate");
    const setLevelSelector = selector("setLevel:");
    const setHidesSelector = selector("setHidesOnDeactivate:");
    const read = (): WindowState => ({
      level: Number(getLevel(window, level).toString()),
      hidesOnDeactivate: getFlag(window, hidesOnDeactivate),
    });
    const write = (state: WindowState) => {
      setFlag(window, setHidesSelector, state.hidesOnDeactivate);
      setLevel(window, setLevelSelector, state.level);
    };

    const original = read();
    const target = previous ?? {
      level: Math.max(original.level, getFloatingWindowLevel(ctypes)),
      hidesOnDeactivate: true,
    };
    write(target);
    const result = read();
    if (result.level !== target.level || result.hidesOnDeactivate !== target.hidesOnDeactivate) {
      write(original);
      throw new Error("macOS did not apply the note window level.");
    }
    if (pinned) unpinnedState.set(note, original);
    else unpinnedState.delete(note);
  } finally {
    objc.close();
  }
}

function getFloatingWindowLevel(ctypes: any): number {
  const graphics = ctypes.open("/System/Library/Frameworks/CoreGraphics.framework/CoreGraphics");
  try {
    const windowLevel = graphics.declare("CGWindowLevelForKey", ctypes.default_abi, ctypes.int32_t, ctypes.int32_t);
    const kCGFloatingWindowLevelKey = 5;
    return windowLevel(kCGFloatingWindowLevelKey);
  } finally {
    graphics.close();
  }
}
