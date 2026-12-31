/* The page in the layers of macOS.
 *
 * Firefox divides a page into tiles. Each of them is a layer of Core Animation, and when the
 * page scrolls, only these layers move. This module finds them. PageMirror shows them a second
 * time behind the bar: macOS itself draws and moves both in the same frame, so that nothing
 * has to be predicted, and nothing can lag behind. PageSlide moves the page aside while the
 * user swipes to another one.
 */

import { ctypes } from "chrome://kalahari/content/firefox.sys.mjs";
import { connect, nativeWindow, tryFirst, tryLayers, Id, Matrix, Point, Rect } from "chrome://kalahari/content/macos.sys.mjs";

const { bool, double, float, int, long, size_t, uint8_t, uint32_t, unsigned_long } = ctypes;

const FLAG = "kalahari.native.layers";
const TILE = { width: 1024, height: 512 }; // pixels of the screen, a constant of Firefox

const settings = {
  reach: 600, // pt below the edge of the page, where tiles get ready for the bar
  memory: 1100, // pt around the edge, in which the last content of a tile is kept
  trail: 96, // MB for the lower ends of all tiles further up
  spare: 48, // pt that a page can move until the script notices a new tile
  atOnce: 2, // copies and comparisons in one frame, so that none of them takes too long
  tolerance: 1, // pt
  doubt: 64, // pt that a page can move without its tiles before they are considered the wrong ones
  rest: 150, // ms without a movement, after which the reported position of a page is reliable
  settle: 100, // ms after the page has moved sideways, until its layers are certainly in place
};

let mac;
let surfaces = null; // functions for the finished pictures of Firefox

// The order of the layers behind the bar. Each sheet of tiles has its own space: a row lies in
// front of the next one, and behind it is what hangs above that one.
const ORDER = { sheet: 1e5, between: 5e4, live: 1e4, still: -1e7 };

/* Functions for the pixels of these pictures. */
const bytesOf = library => {
  const system = ctypes.open("/usr/lib/libSystem.B.dylib");
  const declare = (name, ...types) => library.declare(name, ctypes.default_abi, ...types);
  const [lock, unlock] = ["IOSurfaceLock", "IOSurfaceUnlock"].map(name => declare(name, int, Id, uint32_t, Id));
  const start = declare("IOSurfaceGetBaseAddress", Id, Id);
  const [width, height, line, unit] = ["Width", "Height", "BytesPerRow", "BytesPerElement"].map(name => declare(`IOSurfaceGet${name}`, size_t, Id));
  const format = declare("IOSurfaceGetPixelFormat", uint32_t, Id);
  return {
    create: declare("IOSurfaceCreate", Id, Id),
    valueOf: declare("IOSurfaceCopyValue", Id, Id, Id),
    setValue: declare("IOSurfaceSetValue", ctypes.void_t, Id, Id, Id),
    copy: system.declare("memcpy", ctypes.default_abi, Id, Id, Id, size_t),
    compare: system.declare("memcmp", ctypes.default_abi, int, Id, Id, size_t),
    formOf: content => ({
      width: Number(width(content)),
      height: Number(height(content)),
      line: Number(line(content)),
      unit: Number(unit(content)),
      format: format(content),
    }),
    /* use() receives a function for the address of each row, which is only valid until its end. */
    open(content, isChange, use) {
      const options = isChange ? 0 : 1; // kIOSurfaceLockReadOnly
      if (lock(content, options, null)) {
        return null;
      }
      try {
        const size = Number(line(content));
        const bytes = ctypes.cast(start(content), uint8_t.array(size * Number(height(content))).ptr).contents;
        return use((row, start = 0) => bytes.addressOfElement(row * size + start));
      } finally {
        unlock(content, options, null);
      }
    },
  };
};

/* Distances of the drawn part of a tile from its edges, if everything is drawn. */
const WHOLE = { left: 0, top: 0, right: 0, bottom: 0 };

const near = (one, other) => Math.abs(one - other) <= settings.tolerance;
const isInside = ({ x, y, width, height }, page, reach = 1) =>
  x >= page.x - reach && y >= page.y - 1 && x + width <= page.x + page.width + reach && y + height <= page.y + page.height + 1;

export class PageLayers {
  static create(window) {
    try {
      mac = connect();
      if (!mac || !["CAPortalLayer", "CAFilter", "CAKeyframeAnimation"].every(name => mac.has(name)) || !tryLayers()) {
        return null;
      }
      if (!surfaces) {
        const [library, foundation] = ["IOSurface", "CoreFoundation"].map(name => ctypes.open(`/System/Library/Frameworks/${name}.framework/${name}`));
        const declare = name => library.declare(name, ctypes.default_abi, ctypes.void_t, Id);
        const typeOf = foundation.declare("CFGetTypeID", ctypes.default_abi, unsigned_long, Id);
        const type = String(library.declare("IOSurfaceGetTypeID", ctypes.default_abi, unsigned_long)());
        surfaces = {
          hold: declare("IOSurfaceIncrementUseCount"),
          free: declare("IOSurfaceDecrementUseCount"),
          // Layers can also show images or the frames of a video.
          has: content => !content.isNull() && String(typeOf(content)) == type,
          ...bytesOf(library),
        };
        surfaces.isReady = mac.still(rehearse);
      }
      return new PageLayers(window);
    } catch (error) {
      console.error("Kalahari: layers", error);
      return null;
    }
  }

  constructor(window) {
    this.window = window;
    this.own = new Set(); // keys of the layers that PageMirror has put into those of Firefox
    mac.still(() => {
      this.child = mac.send(nativeWindow(window), "mainChildView");
      this.view = mac.send(this.child, "pixelHostingView");
      this.host = mac.send(this.view, "layer");
      this.root = mac.send(this.child, "rootCALayer");
    });
  }

  get enabled() {
    return Services.prefs.getBoolPref(FLAG, true);
  }

  /* Points of macOS for each px of the window. */
  get scale() {
    return this.window.devicePixelRatio / this.window.desktopToDeviceScale;
  }

  /* The place of the visible page in the window, in points. */
  page() {
    const { window, scale } = this;
    const { x, y, width, height } = window.windowUtils.getBoundsWithoutFlushing(window.gBrowser.selectedBrowser);
    return { x: x * scale, y: y * scale, width: width * scale, height: height * scale };
  }

  frameOf(layer) {
    const bounds = mac.ask(layer, "bounds", Rect);
    return mac.ask(layer, "convertRect:toLayer:", Rect, [Rect, Id], bounds, this.host);
  }

  first(layer) {
    const [child] = mac.list(mac.send(layer, "sublayers"));
    return child || null;
  }

  /* The whole window of Firefox a second time, at the same place. */
  mirrorWindow(parent) {
    return mirrorOf(this.host, parent, 0);
  }

  /* Every layer that lies in the page, from back to front. Firefox puts each of them into two
   * others: "outer" cuts off what is not visible, for example everything above the page.
   * Layers of a single color have no content. The reach is how far they may lie beside the
   * page. Only to be used under the lock. */
  read(page, reach = 1) {
    const layers = [];
    for (const outer of mac.list(mac.send(this.root, "sublayers"))) {
      const clip = this.frameOf(outer);
      // The line at the lower edge of the bar belongs to Firefox itself.
      if (isInside(clip, page, reach) && clip.width >= 1 && clip.height >= 1) {
        const inner = this.first(outer);
        const content = inner && this.first(inner);
        layers.push({ outer, clip, content, frame: content && this.frameOf(content), key: content && mac.key(content) });
      }
    }
    return layers;
  }

  /* A picture of the page without copying a single pixel: the same layers once more, with the
   * surfaces that Firefox has finished. */
  keep() {
    const { StatusPanel, windowUtils } = this.window;
    const label = StatusPanel?.isVisible ? windowUtils.getBoundsWithoutFlushing(StatusPanel.panel) : null;
    // The address of a link in the corner is no part of the page.
    const isLabel = ({ x, y, width, height }) =>
      label &&
      x >= label.x * this.scale - 2 &&
      y >= label.y * this.scale - 2 &&
      x + width <= label.right * this.scale + 2 &&
      y + height <= label.bottom * this.scale + 2;
    const page = this.page();
    const keep = () => {
      const layers = this.read(page).filter(({ clip }) => !isLabel(clip));
      return layers.length ? new KeptPage(this, page, layers) : null;
    };
    return mac.still(() => mac.locked(keep));
  }

  isTile({ frame }) {
    const ratio = this.window.desktopToDeviceScale;
    return frame && near(frame.width * ratio, TILE.width) && near(frame.height * ratio, TILE.height);
  }
}

/* A finished picture of Firefox. As long as it is held, Firefox does not draw into it again. */
class Surface {
  static of(layer) {
    const content = mac.send(layer, "contents");
    return surfaces.has(content) ? new Surface(content) : null;
  }

  /* A new one without a picture. */
  static blank({ width, height, line, unit, format }) {
    const form = { Width: width, Height: height, BytesPerRow: line, BytesPerElement: unit, PixelFormat: format };
    const values = Object.values(form).map(value => mac.send(mac.class("NSNumber"), "numberWithLong:", [long], value));
    const names = Object.keys(form).map(name => mac.string(`IOSurface${name}`));
    const native = surfaces.create(mac.send(mac.class("NSDictionary"), "dictionaryWithObjects:forKeys:", [Id, Id], mac.array(values), mac.array(names)));
    if (native.isNull()) {
      return null;
    }
    const surface = new Surface(native);
    mac.send(native, "release");
    return surface;
  }

  constructor(content) {
    this.key = mac.key(content);
    this.content = mac.send(content, "retain");
    surfaces.hold(content);
  }

  /* A copy of the lowest rows with the same format and the same colors. "end" is the number of
   * rows below them that are left out. */
  cut(most, end = 0) {
    const { width, height, line, unit, format } = surfaces.formOf(this.content);
    const rows = end ? Math.min(most, height - end) : most;
    if (!(rows > 0 && rows < height)) {
      return null;
    }
    const strip = Surface.blank({ width, height: rows, line, unit, format });
    if (!strip) {
      return null;
    }
    const native = strip.content;
    const name = mac.string("IOSurfaceColorSpace");
    const colors = surfaces.valueOf(this.content, name);
    if (!colors.isNull()) {
      surfaces.setValue(native, name, colors);
      mac.send(colors, "release");
    }
    const copy = (from, to) => !!surfaces.copy(to(0), from(height - end - rows), rows * line);
    const isSame = surfaces.formOf(native).line == line;
    if (isSame && surfaces.open(this.content, false, from => surfaces.open(native, true, to => copy(from, to)))) {
      strip.size = rows * line;
      return strip;
    }
    strip.release();
    return null;
  }

  /* Whether this strip still shows what lies in a picture, "end" rows above its lower end. Something that
   * moves by itself makes no difference, in contrast to a page that has changed its layout.
   * Only counts what Firefox has drawn, up to these distances from the edges in pixels. */
  isFrom(picture, end, { left, top, right, bottom } = WHOLE) {
    const [strip, whole] = [this, picture].map(({ content }) => surfaces.formOf(content));
    const start = Math.ceil(left) * whole.unit;
    const size = Math.floor(whole.width - right) * whole.unit - start;
    if (strip.line != whole.line) {
      return false;
    }
    const first = whole.height - end - strip.height;
    const isDrawn = row => first + row >= top && first + row < whole.height - bottom;
    const rows = Array.from({ length: Math.ceil(strip.height / 8) }, (_, i) => i * 8).filter(isDrawn);
    if (!rows.length || size <= 0) {
      return true;
    }
    const isEqual = (one, other) => row => !surfaces.compare(one(row, start), other(first + row, start), size);
    const compare = (one, other) => rows.filter(isEqual(one, other)).length >= rows.length / 2;
    return !!surfaces.open(this.content, false, one => surfaces.open(picture.content, false, other => compare(one, other)));
  }

  release() {
    surfaces.free(this.content);
    mac.send(this.content, "release");
  }
}

/* The first use of the pixels, right after the start. If it ended Firefox, the mark of
 * tryLayers() would still be there. Returns whether copies are possible. */
const rehearse = () => {
  const whole = Surface.blank({ width: 64, height: 16, line: 256, unit: 4, format: 0x42475241 }); // BGRA
  const strip = whole?.cut(8);
  const isFine = !!strip?.isFrom(whole);
  [whole, strip].forEach(surface => surface?.release());
  return isFine;
};

/* An own layer. Whoever creates it has to discard it. */
class Layer {
  constructor(name = "CALayer") {
    this.native = mac.send(mac.send(mac.class(name), "alloc"), "init");
  }

  set(name, type, value) {
    mac.send(this.native, name, [type], value);
    return this;
  }

  /* Only passes on what has changed. */
  place(x, y, width, height) {
    const key = [x, y, width, height].join();
    if (key != this.frame) {
      this.frame = key;
      this.set("setFrame:", Rect, new Rect(x, y, width, height));
    }
    return this;
  }

  fill(color, alpha) {
    const key = [color, alpha].join();
    if (key != this.color) {
      this.color = key;
      this.set("setBackgroundColor:", Id, mac.color(color, alpha));
    }
    return this;
  }

  show(isVisible) {
    if (isVisible != this.isVisible) {
      this.isVisible = isVisible;
      this.set("setHidden:", bool, !isVisible);
    }
    return this;
  }

  lift(order) {
    if (order != this.order) {
      this.order = order;
      this.set("setZPosition:", double, order);
    }
    return this;
  }

  addTo(parent) {
    mac.send(parent.native || parent, "addSublayer:", [Id], this.native);
    return this;
  }

  remove() {
    mac.send(this.native, "removeFromSuperlayer");
    return this;
  }

  /* Afterwards, every further use is an error in the script, and not the end of Firefox. */
  discard() {
    this.remove();
    mac.send(this.native, "release");
    this.native = Id(0);
  }
}

class KeptPage {
  constructor({ host, own }, { x, y }, layers) {
    const { width, height } = mac.ask(host, "bounds", Rect);
    this.own = own;
    this.surfaces = [];
    this.layer = new Layer().set("setGeometryFlipped:", bool, mac.ask(host, "isGeometryFlipped", bool)).place(-x, -y, width, height);
    layers.forEach(({ outer }) => this.copy(outer, this.layer));
    this.size = this.surfaces.length * TILE.width * TILE.height * 4; // bytes
  }

  copy(original, parent) {
    const copy = new Layer();
    const take = (name, type) => copy.set(`set${name[0].toUpperCase()}${name.slice(1)}:`, type, mac.ask(original, name, type));
    take("anchorPoint", Point);
    take("bounds", Rect);
    take("position", Point);
    take("transform", Matrix);
    take("masksToBounds", bool);
    take("cornerRadius", double);
    take("maskedCorners", unsigned_long);
    take("contentsScale", double);
    take("contentsGravity", Id);
    take("backgroundColor", Id);
    const surface = Surface.of(original);
    if (surface) {
      this.surfaces.push(surface);
      copy.set("setContents:", Id, surface.content);
    }
    copy.addTo(parent);
    for (const child of mac.list(mac.send(original, "sublayers"))) {
      this.own.has(mac.key(child)) || this.copy(child, copy);
    }
    // From now on, the layer around it holds the copy.
    mac.send(copy.native, "release");
  }

  discard() {
    mac.still(() => {
      this.layer.discard();
      this.surfaces.forEach(surface => surface.release());
    });
  }
}

/* The part of a surface that Firefox has drawn, at its place in a tile. */
class Part {
  constructor(parent) {
    this.frame = new Layer().set("setMasksToBounds:", bool, true).show(false).addTo(parent);
    this.picture = new Layer().addTo(this.frame);
  }

  get native() {
    return this.frame.native;
  }

  /* The surface contains all of the tile, or "tall" points that end "end" points above its
   * lower edge. */
  show(surface) {
    this.frame.show(!!surface);
    if (surface?.key != this.key) {
      this.key = surface?.key;
      this.picture.set("setContents:", Id, surface ? surface.content : null);
    }
    return this;
  }

  place(x, y, { width, height }, { tall, end }, { left, top, right, bottom }) {
    this.frame.place(x + left, y + top, Math.max(0, width - left - right), Math.max(0, height - top - bottom));
    this.picture.place(-left, height - end - tall - top, width, tall);
    return this;
  }

  discard() {
    this.picture.discard();
    this.frame.discard();
  }
}

/* Shows another layer a second time. macOS keeps it exactly where the original is, even if
 * the original itself is invisible. The mirror has to be drawn after the original. */
const mirrorOf = (source, parent, order, hasTransform = false) => {
  const { width, height } = mac.ask(source, "bounds", Rect);
  return new Layer("CAPortalLayer")
    .set("setSourceLayer:", Id, source)
    .set("setMatchesPosition:", bool, true)
    .set("setMatchesTransform:", bool, hasTransform)
    .set("setMatchesOpacity:", bool, false)
    .set("setZPosition:", double, order)
    .place(0, 0, width, height)
    .addTo(parent);
};

/* The page behind the bar.
 *
 *   tiles     mirrors of the tiles of the page. Firefox only removes a tile when nothing of it
 *             is visible any more, although the bar may still need it.
 *   holders   Therefore, each tile carries an invisible layer above its upper edge with what
 *             belongs there: the last content of the tile before it, and below this the small
 *             pictures that the page itself draws, for parts that were never visible.
 *   trail     On the way back up, the bar shows a part of the page before Firefox draws it
 *             again, but hardly more of it than its own height. The lower ends of all tiles
 *             further up are therefore sufficient, and need little memory.
 *   still     Firefox sometimes replaces all of its layers at once, for example when a sidebar
 *             comes or goes. For these few frames, the same pictures lie at the very back.
 *
 * Both are blurred together, and the color of the bar lies on top. Beside the page, for example
 * above a sidebar, the bar only has this color and nothing behind it. */
export class PageMirror {
  static create(layers, parent, look) {
    try {
      return layers && new PageMirror(layers, parent, look);
    } catch (error) {
      console.error("Kalahari: mirror", error);
      return null;
    }
  }

  constructor(layers, parent, { blur, saturation }) {
    this.layers = layers;
    this.tiles = new Map(); // key of a layer -> its tile
    this.others = new Map(); // key of a layer -> mirror of a video
    this.strangers = new Set(); // keys of the layers that do not move with the page
    this.memory = new Map(); // place in the page -> last surface
    this.levels = new Map(); // name of a sheet -> its last position, counted from the back
    this.carried = new Map(); // place in the page -> copy of a tile in front of the page
    this.carrier = null; // tile of the page itself, with these copies
    this.drawn = new Map(); // place in the page -> how far the drawn part is away from the edges of its tile
    this.trail = new Map(); // place in the page -> lower end of the last surface, from the oldest to the newest
    this.leaving = []; // surfaces that only have to leave their lower end behind
    this.returning = []; // surfaces of a place that had left its lower end behind
    this.pictures = []; // { id, image, y, width, height } in points, from back to front
    this.lively = null; // the parts of the last one that move by themselves, in the same form
    this.page = null; // the place of the page
    this.earlier = null; // the one before the last change
    this.changed = 0; // the time of this change
    this.offset = null; // how far the page is scrolled on the screen, in points
    this.learned = null; // the same at the time when the first tiles were recognized
    this.shifted = 0; // the time of the last movement of the tiles
    mac.still(() => {
      this.view = new Layer().set("setMasksToBounds:", bool, true).show(false).addTo(parent);
      this.behind = new Layer().set("setMasksToBounds:", bool, true).addTo(this.view);
      const holder = new Layer().set("setMasksToBounds:", bool, true).set("setZPosition:", double, ORDER.still).show(false).addTo(this.behind);
      this.still = { holder, pictures: [] };
      this.tint = new Layer().addTo(this.view);
      this.sides = [new Layer().addTo(this.view), new Layer().addTo(this.view)];
    });
    this.setFilters(blur, saturation);
  }

  setFilters(blur, saturation) {
    const filter = (name, key, value) => {
      const result = mac.send(mac.class("CAFilter"), "filterWithName:", [Id], mac.string(name));
      mac.send(result, "setValue:forKey:", [Id, Id], mac.number(value), mac.string(key));
      return result;
    };
    mac.still(() => {
      const blurred = filter("gaussianBlur", "inputRadius", blur);
      mac.send(blurred, "setValue:forKey:", [Id, Id], mac.number(1), mac.string("inputNormalizeEdges"));
      const filters = mac.array([blurred, filter("colorSaturate", "inputAmount", saturation)]);
      this.behind.set("setFilters:", Id, filters);
    });
  }

  get isVisible() {
    return this.view.isVisible;
  }

  /* Brings everything up to date. "scroll" is the position that the page has reported, in
   * points, and exact as soon as the page rests. "moved" and "reported" are the times of the
   * last known movement and of this report, and "isClose" stands for a position that is almost
   * right. Returns whether the mirror knows the page. */
  follow(scroll, { moved, reported, isClose }) {
    const follow = () => {
      const { page, seen } = this.read();
      const { shifted } = this;
      const isResting = Date.now() - Math.max(moved, shifted) > settings.rest && reported > shifted;
      const offset = this.recognize(seen, page, scroll, { isResting, isClose });
      if (offset === null) {
        this.hide();
        return false;
      }
      this.offset = offset;
      const cells = this.cells(seen, page, offset);
      if (!cells.size) {
        this.hide();
        return false;
      }
      this.collect(cells, seen);
      this.collectOthers(seen, page);
      this.hold(page);
      this.keepStill(page, isResting);
      this.tidy();
      this.view.show(true);
      return true;
    };
    return mac.still(() => {
      const isKnown = mac.locked(follow);
      this.keepTrail();
      return isKnown;
    });
  }

  /* The page and its layers. While the page moves sideways or changes its width, the layers are
   * still at an earlier place, which the grid of the tiles tells. */
  read() {
    const { layers } = this;
    const page = layers.page();
    const now = Date.now();
    if (page.x != this.page?.x || page.width != this.page.width) {
      this.earlier = this.page;
      this.changed = now;
      this.page = page;
    }
    const isSettled = !this.earlier || now - this.changed > settings.settle;
    const seen = layers.read(page, isSettled ? 1 : page.width).filter(({ content }) => content);
    if (isSettled) {
      return { page, seen };
    }
    const votes = new Map();
    for (const { frame } of seen.filter(layer => layers.isTile(layer))) {
      const way = frame.x - page.x;
      const x = Math.round((page.x + way - Math.round(way / frame.width) * frame.width) * 4) / 4;
      votes.set(x, (votes.get(x) || 0) + 1);
    }
    const [[x] = [page.x]] = [...votes].sort(([, one], [, other]) => other - one);
    const place = { ...page, x, width: Math.max(page.width, this.earlier.width) };
    return { page: place, seen: seen.filter(({ clip }) => isInside(clip, place)) };
  }

  /* The first tile begins at the top of the page. An approximate position is therefore enough
   * to find the exact one. */
  locate(seen, page, scroll) {
    const votes = new Map();
    for (const { frame } of seen.filter(layer => this.layers.isTile(layer))) {
      const place = frame.y - page.y;
      const offset = Math.round((Math.round((scroll + place) / frame.height) * frame.height - place) * 4) / 4;
      votes.set(offset, (votes.get(offset) || 0) + 1);
    }
    const [[offset] = []] = [...votes].sort(([, one], [, other]) => other - one);
    return Math.abs(offset - scroll) <= settings.doubt ? offset : null;
  }

  /* The tiles that are already known tell how far the page is scrolled. Without them, for
   * example after Firefox has replaced all of them, the reported position has to help. */
  recognize(seen, page, scroll, { isResting, isClose }) {
    const votes = new Map();
    for (const { key, frame } of seen) {
      const tile = this.tiles.get(key);
      if (tile) {
        const offset = Math.round((tile.y - (frame.y - page.y)) * 4) / 4;
        votes.set(offset, (votes.get(offset) || 0) + 1);
      }
    }
    const [[offset] = []] = [...votes].sort(([one, count], [other, many]) => many - count || Math.abs(one - scroll) - Math.abs(other - scroll));
    // At the top of a page, a background with a fixed place looks like the page itself.
    const isFixed = offset === this.learned && Math.abs(offset - scroll) > settings.doubt;
    if (offset === undefined || isFixed || (isResting && !near(offset, scroll))) {
      this.clear();
      this.learned = isResting ? scroll : isClose && !isFixed ? this.locate(seen, page, scroll) : null;
      return this.learned;
    }
    if (offset !== this.offset) {
      this.shifted = Date.now();
    }
    if (!near(offset, this.learned)) {
      this.learned = null;
    }
    return offset;
  }

  /* The tiles of the page itself. Elements that keep their place have tiles of their own, which
   * do not fit into the grid while the page is scrolled. Every now and then, they do for
   * a moment, and must not be mistaken for the page then. Firefox puts everything in front of
   * such an element onto another sheet of tiles, with the same grid. All sheets move together. */
  cells(seen, page, offset) {
    const { strangers } = this;
    const keys = new Set(seen.map(({ key }) => key));
    strangers.forEach(key => keys.has(key) || strangers.delete(key));
    const sheets = []; // from back to front: place -> tile
    let isApart = true; // whether something else lies in front of the last tile
    for (const layer of seen) {
      const { frame, key } = layer;
      const y = frame.y - page.y + offset;
      const row = Math.round(y / frame.height);
      const isFitting = this.layers.isTile(layer) && row >= 0 && near(y, row * frame.height);
      if (!isFitting || strangers.has(key)) {
        isApart = true;
        strangers.add(key);
        layer.order = (sheets.length - 1) * ORDER.sheet + ORDER.between;
        continue;
      }
      const place = `${Math.round(frame.x - page.x)} ${row}`;
      if (isApart || sheets.at(-1).has(place)) {
        sheets.push(new Map());
        isApart = false;
      }
      sheets.at(-1).set(place, { ...layer, level: sheets.length - 1, row, x: frame.x - page.x, y: row * frame.height });
    }
    if (!sheets.length) {
      strangers.clear();
    }
    this.top = Math.max(0, sheets.length - 1) * ORDER.sheet;
    const names = this.nameSheets(sheets);
    return new Map(sheets.flatMap((tiles, level) => [...tiles].map(([place, tile]) => [`${names[level]} ${place}`, tile])));
  }

  /* A sheet keeps its name as long as some of its tiles are known, even if others come and go
   * behind it. All that is remembered of the page belongs to these names. */
  nameSheets(sheets) {
    const names = [];
    const claim = name => (name === undefined || names.includes(name) ? undefined : name);
    sheets.forEach((tiles, level) => {
      const known = [...tiles.values()].map(({ key }) => this.tiles.get(key)?.sheet).filter(sheet => sheet !== undefined);
      names[level] = claim(known[0]);
    });
    sheets.forEach((tiles, level) => {
      if (names[level] === undefined) {
        let name = level;
        while (names.includes(name)) {
          name = Math.max(sheets.length, name + 1);
        }
        names[level] = name;
      }
    });
    names.forEach((name, level) => this.levels.set(name, level));
    return names;
  }

  collect(cells, seen) {
    this.now = Date.now();
    // At the top of a page, elements with a fixed place look like the page itself.
    const keys = new Set([...cells.values()].map(({ key }) => key));
    for (const { key } of seen) {
      this.tiles.has(key) && !keys.has(key) && this.dropWrong(this.tiles.get(key));
    }
    for (const [cell, { key, content, frame, clip, level, row, x, y }] of cells) {
      if (y - this.offset > settings.reach) {
        continue;
      }
      let tile = this.tiles.get(key);
      if (tile && tile.cell != cell) {
        this.dropWrong(tile);
        tile = null;
      }
      if (!tile) {
        // Firefox has replaced the layer at this place.
        for (const other of this.tiles.values()) {
          other.cell == cell && this.drop(other);
        }
        const { width, height } = frame;
        const sheet = Number(cell.split(" ")[0]);
        tile = { key, cell, content: mac.send(content, "retain"), sheet, row, x, y, width, height };
        tile.mirror = mirrorOf(content, this.behind, 0);
        this.tiles.set(key, tile);
      }
      tile.level = level;
      tile.order = level * ORDER.sheet - 2 * row;
      tile.mirror.lift(tile.order);
      tile.seen = this.now;
      this.measure(tile, frame, clip);
    }
    // Also those that have been removed from the page a moment ago.
    for (const tile of this.tiles.values()) {
      this.remember(tile);
    }
  }

  /* Firefox only draws the part of a tile in which the page has something. The rest contains
   * whatever the surface showed before. Firefox cuts it off, together with everything outside
   * of the visible page. An edge is therefore known as long as the page itself does not end
   * there. Until then, the part above the page only counts as drawn for the rearmost sheet. */
  measure(tile, frame, clip) {
    const { page } = this;
    const known = this.drawn.get(tile.cell);
    const { last } = tile;
    const side = (name, now, edge, end, before, place, placeBefore) => {
      const inset = Math.abs(edge - now);
      if (near(inset, 0)) {
        return 0;
      }
      const isScreen = near(edge, end) || (last && !near(place, placeBefore) && near(edge, before));
      return isScreen ? Math.min(known?.[name] ?? (name == "top" && tile.level ? inset : 0), inset) : inset;
    };
    const right = ({ x, width }) => x + width;
    const bottom = ({ y, height }) => y + height;
    this.drawn.set(tile.cell, {
      left: side("left", frame.x, clip.x, page.x, last?.clip.x, frame.x, last?.frame.x),
      top: side("top", frame.y, clip.y, page.y, last?.clip.y, frame.y, last?.frame.y),
      right: side("right", right(frame), right(clip), right(page), last && right(last.clip), frame.x, last?.frame.x),
      bottom: side("bottom", bottom(frame), bottom(clip), bottom(page), last && bottom(last.clip), frame.y, last?.frame.y),
    });
    tile.last = { frame, clip };
  }

  remember({ cell, content, x, y, width, height }) {
    const surface = mac.send(content, "contents");
    const last = this.memory.get(cell);
    if (surfaces.has(surface) && last?.surface.key != mac.key(surface)) {
      last?.surface.release();
      this.memory.set(cell, { surface: Surface.of(content), x, y, width, height, tall: height, end: 0 });
      this.trail.has(cell) && this.returning.push(cell);
    }
  }

  /* Copies the lower ends, and compares those of the places that are visible again. Both of
   * them read pixels, and Firefox does not have to wait for this. */
  keepTrail() {
    const { trail } = this;
    const ratio = this.layers.window.desktopToDeviceScale;
    const drop = cell => {
      trail.get(cell).surface.release();
      trail.delete(cell);
    };
    for (const cell of this.returning.splice(0, settings.atOnce)) {
      const strip = trail.get(cell);
      const now = this.memory.get(cell);
      if (strip && now) {
        // Another content at this place: the page has changed, and what lies further up with it.
        const column = cell.replace(/\d+$/, "");
        const drawn = Object.entries(this.drawn.get(cell) ?? WHOLE).map(([side, inset]) => [side, inset * ratio]);
        const isValid = strip.surface.isFrom(now.surface, Math.round(strip.end * ratio), Object.fromEntries(drawn));
        [...trail.keys()].filter(key => key == cell || (!isValid && key.startsWith(column))).forEach(key => {
          drop(key);
          isValid || key == cell || this.drawn.delete(key);
        });
      }
    }
    if (!this.leaving.length) {
      return;
    }
    for (const { cell, surface, place } of this.leaving.splice(0, settings.atOnce)) {
      const rows = Math.ceil((this.tall + settings.spare) * ratio);
      const end = Math.floor((this.drawn.get(cell)?.bottom ?? 0) * ratio);
      const strip = surface.cut(rows, end);
      surface.release();
      trail.has(cell) && drop(cell);
      strip && trail.set(cell, { ...place, surface: strip, tall: surfaces.formOf(strip.content).height / ratio, end: end / ratio });
    }
    let size = [...trail.values()].reduce((sum, { surface }) => sum + surface.size, 0);
    for (const [cell, { surface }] of trail) {
      if (size <= settings.trail * 2 ** 20) {
        break;
      }
      size -= surface.size;
      drop(cell);
    }
  }

  /* Videos often have layers of their own, in front of the tiles or behind a gap in them. */
  collectOthers(seen, page) {
    const others = new Set();
    for (const layer of seen) {
      const { key, content, frame, order } = layer;
      const isLarge = frame.width > 64 && frame.height > 64;
      if (isLarge && !this.layers.isTile(layer) && frame.y - page.y < settings.reach) {
        others.add(key);
        if (!this.others.has(key)) {
          this.others.set(key, { mirror: mirrorOf(content, this.behind, order, true), content: mac.send(content, "retain") });
        }
        this.others.get(key).mirror.lift(order);
      }
    }
    for (const [key, other] of this.others) {
      if (!others.has(key)) {
        this.dropOther(key, other);
      }
    }
  }

  /* What hangs above the upper edge of each tile. */
  hold(page) {
    const left = Math.min(...[...this.tiles.values()].map(({ x }) => x));
    for (const tile of this.tiles.values()) {
      const { content, level, row, x, width, height } = tile;
      // The pictures show the whole page, and therefore lie behind all of its tiles.
      const isFirst = x == left && !level;
      if (!tile.holder) {
        tile.holder = new Layer().set("setMasksToBounds:", bool, true).set("setOpacity:", float, 0).addTo(content);
        this.layers.own.add(mac.key(tile.holder.native));
        tile.live = new Layer().set("setMasksToBounds:", bool, true).set("setOpacity:", float, 0).show(false).addTo(content);
        this.layers.own.add(mac.key(tile.live.native));
        tile.front = { holder: tile.live, pictures: [] };
        tile.before = new Part(tile.holder);
        tile.before.frame.lift(1);
        tile.pictures = [];
      }
      tile.holder.place(isFirst ? -x : 0, -height, isFirst ? page.width : width, height);
      if (!tile.held) {
        tile.held = mirrorOf(tile.holder.native, this.behind, 0);
      }
      tile.held.lift(tile.order - (isFirst ? 1 : 0.5)).place(0, 0, isFirst ? page.width : width, height);

      const place = tile.cell.replace(/\d+$/, row - 1);
      const before = level ? null : this.memory.get(place) ?? this.trail.get(place);
      tile.before.show(before?.surface).place(isFirst ? x : 0, 0, tile, before ?? { tall: height, end: 0 }, this.drawn.get(place) ?? WHOLE);
      if (!level) {
        this.showDrawn(tile);
      }
      if (isFirst) {
        this.holdPictures(tile);
      } else if (tile.pictures.length) {
        this.lay(tile, tile.y - tile.height, []);
      }
      this.showLive(tile, isFirst && !!this.lively, page);
    }
    this.carry(page);
  }

  /* Single elements often lie in front of the page. Firefox removes their tiles as soon as they
   * have left the page, although the bar still shows them. A tile of the page itself therefore
   * carries the last content of all tiles in front, and moves together with them. Only a tile
   * that is drawn completely and does not leave yet remains visible itself. */
  carry(page) {
    const { offset, carried } = this;
    const present = new Map();
    let carrier = null;
    const distance = ({ y, height }) => Math.abs(y + height / 2 - offset - page.height / 2);
    for (const tile of this.tiles.values()) {
      if (tile.seen == this.now) {
        present.set(tile.cell, tile);
        carrier = !tile.level && (!carrier || distance(tile) < distance(carrier)) ? tile : carrier;
      }
      tile.level && tile.mirror.show(tile.seen == this.now);
    }
    if (carrier != this.carrier) {
      this.dropCarried();
      this.carrier = carrier;
    }
    const isNeeded = (cell, { y, height }) => {
      const { top, bottom } = this.drawn.get(cell) ?? WHOLE;
      return y + height - bottom > offset - this.tall - settings.spare && y + top < offset + height;
    };
    const wanted = new Map();
    for (const place of carrier ? [this.trail, this.memory] : []) {
      for (const [cell, last] of place) {
        const level = this.levels.get(Number(cell.split(" ")[0]));
        if (level && isNeeded(cell, last)) {
          wanted.set(cell, { ...last, order: level * ORDER.sheet - 2 * Number(cell.split(" ")[2]) });
        }
      }
    }
    for (const [cell, last] of wanted) {
      const drawn = this.drawn.get(cell) ?? WHOLE;
      const tile = present.get(cell);
      const isWhole = Object.values(drawn).every(inset => !inset);
      if (tile && isWhole && last.y + last.height > offset + settings.spare) {
        wanted.delete(cell);
        continue;
      }
      tile?.mirror.show(false);
      let copy = carried.get(cell);
      if (!copy) {
        const cover = new Layer().set("setMasksToBounds:", bool, true).set("setOpacity:", float, 0).addTo(carrier.content);
        this.layers.own.add(mac.key(cover.native));
        copy = { cover, part: new Part(cover), mirror: mirrorOf(cover.native, this.behind, 0) };
        carried.set(cell, copy);
      }
      const { width, height } = last;
      copy.cover.place(last.x - carrier.x, last.y - carrier.y, width, height);
      copy.part.show(last.surface).place(0, 0, last, last, drawn);
      copy.mirror.lift(last.order).place(0, 0, width, height);
    }
    [...carried.keys()].filter(cell => !wanted.has(cell)).forEach(cell => this.dropCopy(cell));
  }

  dropCopy(cell) {
    const { cover, part, mirror } = this.carried.get(cell);
    this.layers.own.delete(mac.key(cover.native));
    [mirror, part, cover].forEach(layer => layer.discard());
    this.carried.delete(cell);
  }

  dropCarried() {
    [...this.carried.keys()].forEach(cell => this.dropCopy(cell));
    this.carrier = null;
  }

  /* Firefox does not draw anything above the edge of the page. The places where the content
   * moves by itself are therefore newer on the last picture than on all tiles, and lie in front
   * of them. They belong to a tile, so that macOS moves them together with the page. */
  /* A mirror always shows the whole surface. If only a part of it is drawn, a layer with
   * this part takes the place of the original. */
  showDrawn(tile) {
    const drawn = this.drawn.get(tile.cell) ?? WHOLE;
    const isWhole = Object.values(drawn).every(inset => !inset);
    tile.mirror.show(isWhole);
    if (!isWhole && !tile.part) {
      tile.cover = new Layer().set("setMasksToBounds:", bool, true).set("setOpacity:", float, 0).addTo(tile.content);
      this.layers.own.add(mac.key(tile.cover.native));
      tile.part = new Part(tile.cover);
      tile.drawn = mirrorOf(tile.cover.native, this.behind, 0);
    }
    if (tile.part) {
      const { width, height } = tile;
      tile.cover.place(0, 0, width, height);
      tile.part.show(this.memory.get(tile.cell)?.surface).place(0, 0, tile, { tall: height, end: 0 }, drawn);
      tile.drawn.show(!isWhole).lift(tile.order).place(0, 0, width, height);
    }
  }

  showLive(tile, isLively, page) {
    if (!isLively && !tile.live.isVisible) {
      return;
    }
    const { x, y, height, live } = tile;
    live.show(isLively);
    if (isLively) {
      live.place(-x, -height, page.width, 2 * height);
      tile.shown ??= mirrorOf(live.native, this.behind, this.top + ORDER.live);
      tile.shown.lift(this.top + ORDER.live).place(0, 0, page.width, 2 * height); // behind videos, which are never late
      this.lay(tile.front, y - height, [this.lively]);
    }
    tile.shown?.show(isLively);
  }

  holdPictures(tile) {
    this.lay(tile, tile.y - tile.height);
  }

  /* The pictures at the very back would be late while the page scrolls. */
  keepStill({ y, width }, isResting) {
    const { still } = this;
    still.holder.show(isResting).place(0, 0, width, y);
    if (isResting) {
      this.lay(still, this.offset - y);
    }
  }

  /* Lays the pictures onto a sheet that begins "start" points below the top of the page. */
  lay(sheet, start, images = this.pictures) {
    const { holder, pictures } = sheet;
    images.forEach((picture, index) => {
      const layer = (pictures[index] ??= new Layer().addTo(holder));
      layer.place(0, picture.y - start, picture.width, picture.height);
      if (layer.image != picture.id) {
        layer.image = picture.id;
        layer.set("setContents:", Id, picture.image);
      }
    });
    while (pictures.length > images.length) {
      pictures.pop().discard();
    }
    // Above the top of the page is nothing but the color that Safari shows there.
    if (start < 0 && images == this.pictures) {
      sheet.sky ??= new Layer().set("setZPosition:", double, 2).addTo(holder);
      sheet.sky.place(0, 0, this.page?.width ?? 0, -start);
      this.empty && sheet.sky.fill(this.empty);
    }
    sheet.sky?.show(start < 0);
  }

  /* The small pictures of the page, from back to front: { id, y, width, height, draw }. Each of
   * them begins "y" points below the top of the page, and draw() returns its pixels. */
  setPictures(pictures) {
    const key = pictures.map(({ id, width }) => [id, width]).join();
    if (key != this.key) {
      this.key = key;
      const old = this.pictures;
      const find = (list, picture) => list.find(({ id }) => id == picture.id);
      mac.still(() => {
        const last = this.lively;
        const moving = pictures.at(-1);
        this.lively = moving?.drawLively ? { ...moving, image: mac.image(moving.drawLively()) } : null;
        this.pictures = pictures.map(picture => ({ ...picture, image: find(old, picture)?.image ?? mac.image(picture.draw()) }));
        for (const tile of this.tiles.values()) {
          if (tile.pictures?.length) {
            this.holdPictures(tile);
            this.page && this.showLive(tile, !!this.lively, this.page);
          }
        }
        this.lay(this.still, (this.offset ?? 0) - (this.page?.y ?? 0));
        old.filter(picture => !find(this.pictures, picture)).forEach(({ image }) => mac.releaseImage(image));
        last && mac.releaseImage(last.image);
      });
    }
  }

  /* The colors: of the bar and how much it covers, of the page, above its top, and beside it. */
  paint({ tint, alpha, page, empty }, { width, height }, side) {
    mac.still(() => {
      const { scale } = this.layers;
      this.tall = height * scale;
      // The blur ends with the page, because nothing beside it may shine through.
      const { x: left, width: inner } = this.layers.page();
      const right = left + inner;
      this.sides[0].place(0, 0, left, height * scale);
      this.sides[1].place(right, 0, Math.max(0, width * scale - right), height * scale);
      this.fillSides(side);
      for (const layer of [this.view, this.tint]) {
        layer.place(0, 0, width * scale, height * scale);
      }
      this.behind.place(left, 0, inner, height * scale);
      this.empty = empty;
      this.tint.fill(tint, alpha);
      this.behind.fill(page);
      for (const { sky } of [...this.tiles.values(), this.still]) {
        sky?.fill(empty);
      }
    });
  }

  fillSides(color) {
    mac.still(() => this.sides.forEach(side => side.fill(color)));
  }

  /* Layers that are far away or gone for a while are not needed any more. */
  tidy() {
    const isFar = y => Math.abs(y - this.offset) > settings.memory;
    for (const tile of this.tiles.values()) {
      if (tile.seen != this.now && isFar(tile.y)) {
        this.drop(tile);
      }
    }
    for (const [cell, { surface, ...place }] of this.memory) {
      const { y } = place;
      if (isFar(y)) {
        this.memory.delete(cell);
        y < this.offset && this.tall && surfaces.isReady ? this.leaving.push({ cell, surface, place }) : surface.release();
      }
    }
  }

  drop(tile) {
    tile == this.carrier && this.dropCarried();
    this.tiles.delete(tile.key);
    for (const own of [tile.holder, tile.live, tile.cover]) {
      own && this.layers.own.delete(mac.key(own.native));
    }
    const { front } = tile;
    for (const layer of [tile.shown, tile.mirror, tile.drawn, tile.part, tile.cover, tile.held, tile.before, tile.sky, ...(tile.pictures || []), tile.holder, ...(front?.pictures || []), tile.live]) {
      layer?.discard();
    }
    mac.send(tile.content, "release");
  }

  /* A tile that was at the wrong place. Its content does not belong there either. */
  dropWrong(tile) {
    this.drawn.delete(tile.cell);
    this.memory.get(tile.cell)?.surface.release();
    this.memory.delete(tile.cell);
    this.drop(tile);
  }

  dropOther(key, { mirror, content }) {
    this.others.delete(key);
    mirror.discard();
    mac.send(content, "release");
  }

  hide() {
    this.view.show(false);
  }

  /* Another page is visible, or none that can be mirrored. */
  forget() {
    if (this.tiles.size || this.others.size || this.memory.size || this.trail.size || this.isVisible) {
      mac.still(() => this.clear());
    }
    this.offset = this.learned = null;
  }

  clear() {
    this.hide();
    [...this.tiles.values()].forEach(tile => this.drop(tile));
    [...this.others].forEach(([key, other]) => this.dropOther(key, other));
    this.dropCarried();
    this.strangers.clear();
    this.levels.clear();
    this.drawn.clear();
    this.leaving.splice(0).forEach(({ surface }) => surface.release());
    for (const places of [this.memory, this.trail]) {
      places.forEach(({ surface }) => surface.release());
      places.clear();
    }
  }

  remove() {
    this.forget();
    this.setPictures([]);
    const { holder, sky } = this.still;
    mac.still(() => [...this.sides, this.tint, sky, holder, this.behind, this.view].forEach(layer => layer?.discard()));
  }
}

const ABOVE = 1; // NSWindowAbove
let hasMoved = false; // whether a page has been moved since the start

/* Another page and the current one, one above the other, while the user swipes.
 *
 * Everything lies in one view above the page. The fingers move the layers directly, without
 * a new picture by Firefox. After that, the window server finishes the motion alone, so that
 * it stays smooth while Firefox loads the next page. */
export class PageSlide {
  constructor(layers) {
    this.layers = layers;
  }

  /* side 1: the current page moves to the right, above the other one. side -1: the other one
   * arrives from there. "other" is a picture of it: { kept } or { bytes, width, height }.
   * "ground" is the color behind the current page if it has no background of its own. */
  open({ side, other, ground, shade, shadow }) {
    if (!hasMoved) {
      hasMoved = true;
      tryFirst();
    }
    this.close();
    const { layers } = this;
    const page = layers.page();
    const { width, height } = page;
    this.side = side;
    this.width = width;
    this.height = height;
    this.strength = { shade, shadow: shadow.opacity };
    this.shadowWidth = shadow.width;
    this.ground = ground;
    mac.still(() => {
      this.view = mac.send(mac.send(mac.class("ViewRegionContainerView"), "alloc"), "initWithFrame:", [Rect], new Rect(page.x, page.y, width, height));
      mac.send(this.view, "setWantsLayer:", [bool], true);
      this.stage = mac.send(this.view, "layer");
      mac.send(this.stage, "setMasksToBounds:", [bool], true);
      this.other = this.sheet(side > 0 ? 0 : 3, other?.ground);
      this.addPicture(this.other, other);
      this.shade = new Layer().fill([0, 0, 0]).set("setZPosition:", double, 1).place(0, 0, width, height).addTo(this.stage);
      this.shadow = this.gradient(shadow).set("setZPosition:", double, 2).addTo(this.stage);
      if (side > 0) {
        this.current = this.sheet(3, ground);
        const bounds = mac.ask(layers.host, "bounds", Rect);
        this.live = new Layer("CAPortalLayer")
          .set("setSourceLayer:", Id, layers.host)
          .place(-page.x, -page.y, bounds.width, bounds.height)
          .addTo(this.current);
      }
      this.show(0);
      mac.send(layers.child, "addSubview:positioned:relativeTo:", [Id, long, Id], this.view, ABOVE, layers.view);
    });
  }

  sheet(order, ground) {
    const isDark = this.layers.window.matchMedia("(-moz-system-dark-theme)").matches;
    return new Layer()
      .fill(ground || (isDark ? [28, 27, 34] : [255, 255, 255]))
      .set("setMasksToBounds:", bool, true)
      .set("setZPosition:", double, order)
      .place(0, 0, this.width, this.height)
      .addTo(this.stage);
  }

  addPicture(sheet, picture) {
    if (picture?.kept) {
      picture.kept.layer.addTo(sheet);
    } else if (picture?.bytes) {
      const { bytes, width, height } = picture;
      const data = mac.send(mac.class("NSData"), "dataWithBytes:length:", [uint8_t.ptr, unsigned_long], bytes, bytes.length);
      const image = mac.send(mac.send(mac.class("NSImage"), "alloc"), "initWithData:", [Id], data);
      if (!image.isNull()) {
        const { scale } = this.layers;
        this.image = new Layer().set("setContents:", Id, image).place(0, 0, width * scale, height * scale).addTo(sheet);
        mac.send(image, "release");
      }
    }
  }

  /* The shadow, from its darkest place to the left: [[place, opacity], …] */
  gradient({ stops }) {
    const colors = mac.array(stops.map(([, alpha]) => mac.color([0, 0, 0], alpha)));
    const places = mac.array(stops.map(([place]) => mac.number(place)));
    return new Layer("CAGradientLayer")
      .set("setColors:", Id, colors)
      .set("setLocations:", Id, places)
      .set("setStartPoint:", Point, new Point(1, 0.5))
      .set("setEndPoint:", Point, new Point(0, 0.5));
  }

  /* Where everything is after a part of the way, from 0 to 1. */
  at(progress) {
    const { side, width, shadowWidth, strength } = this;
    const ratio = this.layers.window.desktopToDeviceScale;
    const shift = Math.round(width * progress * ratio) / ratio;
    return {
      x: side > 0 ? shift : width - shift,
      shade: (side > 0 ? 1 - progress : progress) * strength.shade,
      shadow: Math.min(1, (width - shift) / shadowWidth) * strength.shadow,
    };
  }

  show(progress) {
    const { x, shade, shadow } = this.at(progress);
    const { width, height, shadowWidth } = this;
    mac.still(() => {
      (this.current || this.other).place(x, 0, width, height);
      this.shadow.place(x - shadowWidth, 0, shadowWidth, height).set("setOpacity:", float, shadow);
      this.shade.set("setOpacity:", float, shade);
    });
  }

  /* From now on, a picture takes the place of the current page, because Firefox may already
   * draw the next one. */
  cover() {
    this.kept = this.layers.keep();
    if (this.kept) {
      mac.still(() => {
        if (this.live) {
          this.live.discard();
          this.live = null;
        } else {
          this.below = this.sheet(0, this.ground);
        }
        this.kept.layer.addTo(this.current || this.below);
      });
    }
    return !!this.kept;
  }

  /* The window server moves everything along these parts of the way, one for each frame. */
  run(way, rate) {
    const places = way.map(progress => this.at(progress));
    const move = (layer, property, values) => {
      const motion = mac.send(mac.class("CAKeyframeAnimation"), "animationWithKeyPath:", [Id], mac.string(property));
      mac.send(motion, "setValues:", [Id], mac.array(values.map(value => mac.number(value))));
      mac.send(motion, "setDuration:", [double], (way.length - 1) / rate);
      mac.send(layer.native, "addAnimation:forKey:", [Id, Id], motion, mac.string(property));
    };
    mac.still(() => {
      this.show(way.at(-1));
      // The position of a layer is the one of its middle.
      move(this.current || this.other, "position.x", places.map(({ x }) => x + this.width / 2));
      move(this.shadow, "position.x", places.map(({ x }) => x - this.shadowWidth / 2));
      move(this.shadow, "opacity", places.map(({ shadow }) => shadow));
      move(this.shade, "opacity", places.map(({ shade }) => shade));
    });
  }

  /* The motion is over, and only the picture of the other page remains. */
  arrive() {
    mac.still(() => [this.current, this.below, this.shade, this.shadow].forEach(layer => layer?.show(false)));
  }

  close() {
    if (this.view) {
      mac.still(() => {
        // Pictures of pages belong to the history, which shows them again another time.
        this.takeOut(this.other);
        for (const layer of [this.live, this.image, this.current, this.below, this.shade, this.shadow, this.other]) {
          layer?.discard();
        }
        mac.send(this.view, "removeFromSuperview");
        mac.send(this.view, "release");
      });
      this.kept?.discard();
    }
    this.view = this.live = this.image = this.current = this.below = this.kept = null;
  }

  takeOut(sheet) {
    mac.list(mac.send(sheet.native, "sublayers")).forEach(layer => mac.send(layer, "removeFromSuperlayer"));
  }
}
