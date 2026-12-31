/* What the other modules need from macOS itself. Firefox has no functions for it, so
 * they talk to AppKit directly. Everywhere else, connect() returns null. This also applies to
 * versions of Firefox in which nobody has checked these parts yet.
 */

import { ctypes } from "chrome://kalahari/content/firefox.sys.mjs";
import { setTimeout } from "resource://gre/modules/Timer.sys.mjs";

// The version of Firefox whose windows and layers these parts know.
const CHECKED = 153;

/* A mistake in native code ends Firefox. This setting holds the version while
 * something runs for the first time. If it is still there at the next start, that
 * version of Firefox does not get along with this module, which then stays off. */
const TRYING = "kalahari.macos.trying";
const TRYING_LAYERS = "kalahari.layers.trying";

const Id = ctypes.voidptr_t;
const { double, char, size_t, bool, uint8_t, int32_t, uint32_t, long, unsigned_long } = ctypes;
const Point = new ctypes.StructType("CGPoint", [{ x: double }, { y: double }]);
const Rect = new ctypes.StructType("CGRect", [{ x: double }, { y: double }, { width: double }, { height: double }]);
const Size = new ctypes.StructType("CGSize", [{ width: double }, { height: double }]);
const Matrix = new ctypes.StructType(
  "CATransform3D",
  Array.from({ length: 16 }, (_, i) => ({ ["m" + i]: double }))
);
const Transform = new ctypes.StructType("CGAffineTransform", [{ a: double }, { b: double }, { c: double }, { d: double }, { tx: double }, { ty: double }]);

export { Id, Matrix, Point, Rect, Size };

/* The part of the Objective-C runtime and of Core Graphics that is needed here. */
class Mac {
  constructor() {
    this.objc = ctypes.open("/usr/lib/libobjc.A.dylib");
    this.graphics = ctypes.open("/System/Library/Frameworks/CoreGraphics.framework/CoreGraphics");
    const objc = (name, ...types) => this.objc.declare(name, ctypes.default_abi, ...types);
    const graphics = (name, ...types) => this.graphics.declare(name, ctypes.default_abi, ...types);
    this.getClass = objc("objc_getClass", Id, char.ptr);
    this.selector = objc("sel_registerName", Id, char.ptr);
    this.pushPool = objc("objc_autoreleasePoolPush", Id);
    this.popPool = objc("objc_autoreleasePoolPop", ctypes.void_t, Id);
    this.responds = objc("objc_msgSend", bool, Id, Id, Id);
    this.senders = new Map();

    this.createColorSpace = graphics("CGColorSpaceCreateWithName", Id, Id);
    this.createContext = graphics("CGBitmapContextCreate", Id, uint8_t.ptr, size_t, size_t, size_t, size_t, Id, uint32_t);
    this.createImage = graphics("CGBitmapContextCreateImage", Id, Id);
    this.releaseContext = graphics("CGContextRelease", ctypes.void_t, Id);
    this.releaseImage = graphics("CGImageRelease", ctypes.void_t, Id);
    this.sRGB = this.createColorSpace(this.graphics.declare("kCGColorSpaceSRGB", Id));
  }

  has(name) {
    return !this.getClass(name).isNull();
  }

  class(name) {
    const result = this.getClass(name);
    if (result.isNull()) {
      throw new Error(`${name} does not exist`);
    }
    return result;
  }

  /* send(view, "setFrame:", [Rect], frame): an unknown message is an error here,
   * whereas macOS would end Firefox. */
  send(target, name, types = [], ...values) {
    return this.ask(target, name, Id, types, ...values);
  }

  ask(target, name, result, types = [], ...values) {
    const selector = this.selector(name);
    if (target.isNull() || !this.responds(target, this.selector("respondsToSelector:"), selector)) {
      throw new Error(`No answer to ${name}`);
    }
    const key = [result, ...types].map(type => type.name).join();
    if (!this.senders.has(key)) {
      this.senders.set(key, this.objc.declare("objc_msgSend", ctypes.default_abi, result, Id, Id, ...types));
    }
    return this.senders.get(key)(target, selector, ...values);
  }

  string(text) {
    return this.send(this.class("NSString"), "stringWithUTF8String:", [char.ptr], text);
  }

  /* The members of an NSArray, and the other way round. */
  list(array) {
    const count = array.isNull() ? 0 : Number(this.ask(array, "count", unsigned_long));
    return Array.from({ length: count }, (_, i) => this.send(array, "objectAtIndex:", [unsigned_long], i));
  }

  array(members) {
    const array = this.send(this.class("NSMutableArray"), "array");
    members.forEach(member => this.send(array, "addObject:", [Id], member));
    return array;
  }

  number(value) {
    return this.send(this.class("NSNumber"), "numberWithDouble:", [double], value);
  }

  /* From a color with values up to 255, like everywhere else in the scripts. */
  color([red, green, blue], alpha = 1) {
    const types = [double, double, double, double];
    const color = this.send(this.class("NSColor"), "colorWithSRGBRed:green:blue:alpha:", types, red / 255, green / 255, blue / 255, alpha);
    return this.send(color, "CGColor");
  }

  /* A small picture as a CGImage, which has to be released. Its colors are already
   * multiplied with their alpha. */
  image({ data, width, height }) {
    const alphaLast = 1; // kCGImageAlphaPremultipliedLast
    const context = this.createContext(new Uint8Array(data.buffer, data.byteOffset, data.byteLength), width, height, 8, width * 4, this.sRGB, alphaLast);
    const image = this.createImage(context);
    this.releaseContext(context);
    return image;
  }

  /* The address of an object, to recognize it again. */
  key(object) {
    return ctypes.cast(object, ctypes.uintptr_t).value.toString();
  }

  /* Everything that macOS hands out for a moment only disappears afterwards. */
  pooled(run) {
    const pool = this.pushPool();
    try {
      return run();
    } finally {
      this.popPool(pool);
    }
  }

  /* Runs without the short animations that layers have on their own. */
  still(change) {
    return this.pooled(() => {
      const transaction = this.class("CATransaction");
      this.send(transaction, "begin");
      this.send(transaction, "setDisableActions:", [bool], true);
      try {
        return change();
      } finally {
        this.send(transaction, "commit");
      }
    });
  }

  /* For everything that reads the layers of Firefox. Another thread changes them for each
   * frame, and without this lock, a list or a surface can disappear while it is read. That
   * thread waits meanwhile, which is why nothing in here may wait for Firefox. */
  locked(read) {
    const transaction = this.class("CATransaction");
    this.send(transaction, "lock");
    try {
      return read();
    } finally {
      this.send(transaction, "unlock");
    }
  }
}

let mac;
let areLayersSafe;

/* A mark that remains if Firefox ends unexpectedly. */
function trying(isTrying, mark = TRYING) {
  const { prefs, appinfo } = Services;
  if (isTrying) {
    prefs.setStringPref(mark, appinfo.version);
    prefs.savePrefFile(null);
  } else {
    prefs.clearUserPref(mark);
  }
}

const hasFailed = mark => Services.prefs.getStringPref(mark, "") == Services.appinfo.version;

/* Whether the layers of Firefox may be used. They have a mark of their own for the first
 * minute, so that the buttons keep their glass in any case. */
export function tryLayers() {
  if (areLayersSafe === undefined) {
    areLayersSafe = !hasFailed(TRYING_LAYERS);
    if (areLayersSafe) {
      trying(true, TRYING_LAYERS);
      setTimeout(() => trying(false, TRYING_LAYERS), 60000);
      Services.obs.addObserver(() => trying(false, TRYING_LAYERS), "quit-application");
    } else {
      console.warn("Kalahari: the layers of the page are off, because Firefox ended unexpectedly while they started.");
    }
  }
  return areLayersSafe;
}

/* For the first use of native code. If Firefox is still there after a moment, all is well. */
export function tryFirst() {
  trying(true);
  setTimeout(() => trying(false), 4000);
}

export function connect() {
  if (mac === undefined) {
    mac = null;
    if (hasFailed(TRYING)) {
      console.warn("Kalahari: the parts for macOS are off, because Firefox ended unexpectedly while they started.");
    } else if (Services.appinfo.OS == "Darwin" && parseInt(Services.appinfo.version) == CHECKED) {
      try {
        tryFirst();
        Services.obs.addObserver(() => trying(false), "quit-application");
        mac = new Mac();
      } catch (error) {
        console.error("Kalahari: macOS", error);
      }
    }
  }
  return mac;
}

/* The window of the system that belongs to a window of Firefox. */
export function nativeWindow(window) {
  const base = window.docShell.treeOwner.QueryInterface(Ci.nsIInterfaceRequestor).getInterface(Ci.nsIBaseWindow);
  const [address] = base.nativeHandle.match(/[0-9a-f]+$/i);
  return Id(ctypes.UInt64("0x" + address));
}

/* Gives the glass of an open panel another outline. Firefox fills the window of a panel with an
 * NSGlassEffectView, whose layer can have a mask. Returns whether this is the case. */
export function maskPanel(window, panel, picture) {
  try {
    if (!connect() || !mac.has("NSGlassEffectView")) {
      return false;
    }
    return mac.still(() => {
      const scale = window.devicePixelRatio / window.desktopToDeviceScale;
      const { width, height } = panel.getBoundingClientRect();
      const glass = mac.class("NSGlassEffectView");
      const found = mac.list(mac.send(nativeWindow(window), "childWindows")).find(child => {
        const { width: w, height: h } = mac.ask(child, "frame", Rect);
        const isSame = Math.abs(w - width * scale) < 1.5 && Math.abs(h - height * scale) < 1.5;
        return isSame && mac.ask(child, "isVisible", bool) && mac.ask(mac.send(child, "contentView"), "isKindOfClass:", bool, [Id], glass);
      });
      if (!found) {
        return false;
      }
      const view = mac.send(found, "contentView");
      const layer = mac.send(view, "layer");
      const mask = mac.send(mac.class("CALayer"), "layer");
      const image = mac.image(picture);
      mac.ask(mask, "setFrame:", ctypes.void_t, [Rect], mac.ask(layer, "bounds", Rect));
      mac.ask(mask, "setContents:", ctypes.void_t, [Id], image);
      mac.releaseImage(image);
      mac.ask(view, "setCornerRadius:", ctypes.void_t, [double], 0);
      mac.ask(layer, "setMask:", ctypes.void_t, [Id], mask);
      mac.ask(found, "invalidateShadow", ctypes.void_t);
      return true;
    });
  } catch (error) {
    console.error("Kalahari: panel", error);
    return false;
  }
}

/* Where the pointer is right now, in px of the screen. A mouse event is always a
 * little older. Returns null where macOS cannot be asked. */
export function pointerPosition(window) {
  if (!connect()) {
    return null;
  }
  const pool = mac.pushPool();
  try {
    const { x, y } = mac.ask(mac.class("NSEvent"), "mouseLocation", Point);
    const screens = mac.send(mac.class("NSScreen"), "screens");
    const { height } = mac.ask(mac.send(screens, "firstObject"), "frame", Rect);
    const scale = window.desktopToDeviceScale / window.devicePixelRatio;
    return { x: x * scale, y: (height - y) * scale };
  } finally {
    mac.popPool(pool);
  }
}

/* A new window that stays invisible at first, and then grows to its real size. The
 * window server scales it as a whole, with its buttons and its shadow, just as it
 * does for the animations of the system. */
export class GrowingWindow {
  static create(window) {
    try {
      return connect() && new GrowingWindow(window);
    } catch (error) {
      console.error("Kalahari: new window", error);
      return null;
    }
  }

  constructor(window) {
    this.window = window;
    this.setOpacity(0);
  }

  setOpacity(opacity) {
    mac.send(nativeWindow(this.window), "setAlphaValue:", [double], opacity);
  }

  /* Begins with a small picture of the window. Its middle and its width are given in
   * px of the screen. */
  start({ x, y, width }) {
    const scale = this.window.devicePixelRatio / this.window.desktopToDeviceScale;
    const isFirst = !WindowServer.connection;
    isFirst && trying(true);
    try {
      this.server = new WindowServer(Number(mac.ask(nativeWindow(this.window), "windowNumber", long)));
      this.end = this.server.bounds();
      const height = (width * this.end.height) / this.end.width;
      this.begin = { x: (x - width / 2) * scale, y: (y - height / 2) * scale, width: width * scale, height: height * scale };
      this.show(0);
      this.setOpacity(1);
    } finally {
      isFirst && trying(false);
    }
  }

  /* Shows the window on its way from the small picture (0) to its real place (1). */
  show(share) {
    const { begin, end } = this;
    const at = name => begin[name] + (end[name] - begin[name]) * share;
    this.server.place({ x: at("x"), y: at("y"), width: at("width"), height: at("height") });
  }

  /* Whatever has happened, the window is visible and in its real place afterwards. */
  finish() {
    if (!this.window.closed) {
      try {
        this.server?.place(this.server.bounds());
      } finally {
        this.setOpacity(1);
      }
    }
  }
}

/* The window server puts the picture of each window on the screen. It can show it in
 * another place and size than the window really has. */
class WindowServer {
  static connect() {
    const library = ctypes.open("/System/Library/PrivateFrameworks/SkyLight.framework/SkyLight");
    const declare = (name, ...types) => library.declare(name, ctypes.default_abi, int32_t, ...types);
    this.getBounds = declare("SLSGetWindowBounds", int32_t, uint32_t, Rect.ptr);
    this.getTransform = declare("SLSGetWindowTransform", int32_t, uint32_t, Transform.ptr);
    this.setTransform = declare("SLSSetWindowTransform", int32_t, uint32_t, Transform);
    this.connection = declare("SLSMainConnectionID")();
  }

  constructor(number) {
    if (!WindowServer.connection) {
      WindowServer.connect();
    }
    this.number = number;
    // At rest, a window is only moved to its place. If macOS says something else, it
    // works in another way than this class expects.
    const { x, y } = this.bounds();
    const { a, d, tx, ty } = this.ask(WindowServer.getTransform, new Transform());
    if (Math.hypot(a - 1, d - 1) > 0.01 || Math.hypot(tx + x, ty + y) > 1) {
      throw new Error(`Unexpected transform ${[a, d, tx, ty]} of a window at ${[x, y]}`);
    }
  }

  check(error) {
    if (error) {
      throw new Error(`The window server reports error ${error}`);
    }
  }

  ask(question, answer) {
    this.check(question(WindowServer.connection, this.number, answer.address()));
    return answer;
  }

  /* The real place of the window, in points. */
  bounds() {
    return this.ask(WindowServer.getBounds, new Rect());
  }

  /* The transform leads from a point on the screen to a point in the window. */
  place({ x, y, width, height }) {
    const full = this.bounds();
    const [a, d] = [full.width / width, full.height / height];
    this.check(WindowServer.setTransform(WindowServer.connection, this.number, new Transform(a, 0, 0, d, -x * a, -y * d)));
  }
}
