/* Liquid Glass, drawn by macOS.
 *
 * Firefox draws its window into one layer. Below this layer, the script places views
 * of the system: the bar itself, and one NSGlassEffectView for each capsule of
 * buttons. Firefox leaves these places transparent and only draws the icons on top.
 *
 * As soon as the bar shows a mirror of the page, the order changes: macOS leaves a mirror empty
 * if its original is drawn later. The views then lie above the layer of Firefox, and a mirror
 * of Firefox's own bar lies on top of them.
 *
 * Needs macOS 26 or later. Everywhere else, create() returns null, and the buttons
 * keep the look of the stylesheet.
 */

import { ctypes } from "chrome://kalahari/content/firefox.sys.mjs";
import { connect, nativeWindow, Id, Rect } from "chrome://kalahari/content/macos.sys.mjs";
import { PageLayers, PageMirror } from "chrome://kalahari/content/page-layers.sys.mjs";

const { double, bool, long, unsigned_long } = ctypes;

const BELOW = -1; // NSWindowBelow
const ABOVE = 1; // NSWindowAbove
const WIDTH_SIZABLE = 2; // NSViewWidthSizable
const HEIGHT_SIZABLE = 16; // NSViewHeightSizable
const MIN_X_MARGIN = 1; // NSViewMinXMargin: sticks to the right edge
const MAX_X_MARGIN = 4; // NSViewMaxXMargin: sticks to the left edge
const MAX_Y_MARGIN = 32; // NSViewMaxYMargin: sticks to the top in Firefox's flipped view

const MATERIAL = 21; // NSVisualEffectMaterialUnderWindowBackground, as behind Safari's start page
const BEHIND_WINDOW = 0; // NSVisualEffectBlendingModeBehindWindow
const FOLLOWS_WINDOW = 0; // NSVisualEffectStateFollowsWindowActiveState

const SHRINK = 100; // ms a capsule needs to shrink back after it was pressed

let mac;

export class LiquidGlass {
  static create(window) {
    try {
      mac = connect();
      return mac?.has("NSGlassEffectView") ? new LiquidGlass(window) : null;
    } catch (error) {
      console.error("Kalahari: Liquid Glass", error);
      return null;
    }
  }

  constructor(window) {
    this.window = window;
    this.glass = []; // one view for each capsule
    this.capsules = [];
    this.pressed = null;
    mac.still(() => {
      const child = this.child();
      const bounds = mac.ask(child, "bounds", Rect);
      // Firefox's own container for views of the system. It lets the mouse through.
      this.root = this.view("ViewRegionContainerView", new Rect(0, 0, bounds.width, 100), WIDTH_SIZABLE | MAX_Y_MARGIN);
      this.bar = this.view("ViewRegionContainerView", new Rect(0, 0, bounds.width, 100), WIDTH_SIZABLE | MAX_Y_MARGIN);
      mac.send(this.bar, "setWantsLayer:", [bool], true);
      mac.send(mac.send(this.bar, "layer"), "setContentsGravity:", [Id], mac.string("resize"));
      mac.send(this.root, "addSubview:", [Id], this.bar);
      mac.send(child, "addSubview:positioned:relativeTo:", [Id, long, Id], this.root, BELOW, mac.send(child, "pixelHostingView"));
    });
    this.layers = PageLayers.create(window);
    this.addFront();
    window.addEventListener("unload", () => this.remove(), { once: true });
  }

  mirrorPage(look) {
    return PageMirror.create(this.layers, mac.send(this.bar, "layer"), look);
  }

  /* The tabs, texts and icons of Firefox once more, for the time in which the views lie above
   * them. macOS keeps this mirror up to date by itself. */
  addFront() {
    if (this.layers) {
      mac.still(() => {
        const { width, height } = mac.ask(this.bar, "frame", Rect);
        this.front = this.view("ViewRegionContainerView", new Rect(0, 0, width, height), WIDTH_SIZABLE | MAX_Y_MARGIN);
        mac.send(this.front, "setWantsLayer:", [bool], true);
        mac.send(this.front, "setHidden:", [bool], true);
        const layer = mac.send(this.front, "layer");
        mac.send(layer, "setMasksToBounds:", [bool], true);
        this.copy = this.layers.mirrorWindow(layer);
        mac.send(this.root, "addSubview:", [Id], this.front);
      });
    }
  }

  /* Puts the views above or below the view of Firefox. Only the order of the views counts for
   * the mirrors, the z position of the layers does not. */
  raise(isRaised) {
    if (this.root && this.front && isRaised != !!this.isRaised) {
      this.isRaised = isRaised;
      mac.still(() => {
        mac.send(this.front, "setHidden:", [bool], !isRaised);
        const child = this.child();
        const drawing = mac.send(child, "pixelHostingView");
        const place = isRaised ? ABOVE : BELOW;
        mac.send(child, "addSubview:positioned:relativeTo:", [Id, long, Id], this.root, place, drawing);
      });
    }
  }

  /* Shows several changes in the same frame. */
  atOnce(change) {
    return mac.still(change);
  }

  /* Firefox's main view in this window. */
  child() {
    return mac.send(nativeWindow(this.window), "mainChildView");
  }

  view(name, frame, mask) {
    const view = mac.send(mac.send(mac.class(name), "alloc"), "initWithFrame:", [Rect], frame);
    mac.send(view, "setAutoresizingMask:", [unsigned_long], mask);
    return view;
  }

  /* Places the bar and the capsules, all in px of the window. Each capsule sticks to
   * the left or right edge by itself while the window is being resized. */
  place(bar, capsules, dark) {
    const key = JSON.stringify([bar, capsules, dark, this.window.innerHeight]);
    if (key == this.key || !this.root) {
      return;
    }
    this.key = key;
    this.capsules = capsules.map(capsule => ({ ...capsule, grown: 0 }));
    mac.still(() => {
      const { width, height } = mac.ask(this.child(), "bounds", Rect);
      this.scale = width / this.window.innerWidth;
      mac.send(this.root, "setFrame:", [Rect], new Rect(0, 0, width, (bar.y + bar.height + 20) * this.scale));
      mac.send(this.bar, "setFrame:", [Rect], this.rect(bar));
      if (this.front) {
        mac.send(this.front, "setFrame:", [Rect], this.rect(bar));
        this.copy.place(0, 0, width, height);
      }
      this.setAppearance(this.root, dark);

      while (this.glass.length > capsules.length) {
        this.discard(this.glass.pop());
      }
      this.capsules.forEach((capsule, index) => {
        const mask = MAX_Y_MARGIN | (capsule.right ? MIN_X_MARGIN : MAX_X_MARGIN);
        this.glass[index] ??= this.addGlass(this.rect(capsule), mask);
        mac.send(this.glass[index], "setAutoresizingMask:", [unsigned_long], mask);
        this.setAppearance(this.glass[index], capsule.dark ?? dark);
        this.shape(index);
      });
    });
  }

  /* Usually, macOS shows changes of these views at once, whereas those of Firefox follow one
   * or two frames later. Here, Firefox paints on the main thread, and both arrive in one
   * transaction. Firefox does the same when the size of a window changes. */
  together(change) {
    mac.still(() => {
      if (this.root) {
        mac.ask(this.child(), "ensureNextCompositeIsAtomicWithMainThreadPaint", ctypes.void_t);
      }
      change();
    });
  }

  rect({ x, y, width, height, grown = 0 }) {
    const { scale } = this;
    return new Rect((x - grown) * scale, (y - grown) * scale, (width + 2 * grown) * scale, (height + 2 * grown) * scale);
  }

  shape(index) {
    const capsule = this.capsules[index];
    mac.send(this.glass[index], "setFrame:", [Rect], this.rect(capsule));
    mac.send(this.glass[index], "setCornerRadius:", [double], (Math.min(capsule.width, capsule.height) / 2 + capsule.grown) * this.scale);
  }

  /* A capsule grows at once when its button is pressed, and shrinks back afterwards.
   * Without a name, nothing is pressed any more. */
  press(id) {
    if (id == this.pressed) {
      return;
    }
    this.pressed = id;
    if (!this.moving) {
      this.moving = true;
      this.last = this.window.performance.now();
      this.grow(this.last);
    }
  }

  grow(now) {
    const step = Math.max(0, now - this.last) / SHRINK;
    this.last = now;
    this.moving = false;
    if (!this.root) {
      return;
    }
    mac.still(() => {
      this.capsules.forEach((capsule, index) => {
        const isPressed = this.pressed && capsule.buttons?.includes(this.pressed);
        const size = isPressed ? capsule.growth : Math.max(0, capsule.grown - capsule.growth * step);
        if (size != capsule.grown) {
          capsule.grown = size;
          this.shape(index);
        }
        this.moving ||= !isPressed && size > 0;
      });
    });
    if (this.moving) {
      this.window.requestAnimationFrame(next => this.grow(next));
    }
  }

  addGlass(frame, mask) {
    const view = this.view("NSGlassEffectView", frame, mask);
    if (this.front) {
      mac.send(this.root, "addSubview:positioned:relativeTo:", [Id, long, Id], view, BELOW, this.front);
    } else {
      mac.send(this.root, "addSubview:", [Id], view);
    }
    return view;
  }

  /* The picture of the bar behind the capsules, as ImageData. macOS stretches it. */
  paint(picture) {
    if (!this.root) {
      return;
    }
    mac.still(() => {
      const image = mac.image(picture);
      mac.send(mac.send(this.bar, "layer"), "setContents:", [Id], image);
      mac.releaseImage(image);
    });
  }

  show(visible) {
    if (this.root && visible != this.visible) {
      this.visible = visible;
      mac.still(() => mac.send(this.root, "setHidden:", [bool], !visible));
    }
  }

  /* The material behind the home page, which fills the whole window. */
  showBackdrop(visible, dark) {
    const key = visible && (dark ? "dark" : "light");
    if (!this.root || key == (this.backdropKey ?? false)) {
      return;
    }
    this.backdropKey = key;
    mac.still(() => {
      if (!this.backdrop) {
        const child = this.child();
        const { width, height } = mac.ask(child, "bounds", Rect);
        const frame = new Rect(0, 0, width, height);
        const mask = WIDTH_SIZABLE | HEIGHT_SIZABLE;
        this.backdrop = this.view("ViewRegionContainerView", frame, mask);
        this.material = this.view("NSVisualEffectView", frame, mask);
        mac.send(this.material, "setMaterial:", [long], MATERIAL);
        mac.send(this.material, "setBlendingMode:", [long], BEHIND_WINDOW);
        mac.send(this.material, "setState:", [long], FOLLOWS_WINDOW);
        mac.send(this.backdrop, "addSubview:", [Id], this.material);
        const next = this.isRaised ? mac.send(child, "pixelHostingView") : this.root;
        mac.send(child, "addSubview:positioned:relativeTo:", [Id, long, Id], this.backdrop, BELOW, next);
      }
      if (visible) {
        this.setAppearance(this.material, dark);
      }
      mac.send(this.backdrop, "setHidden:", [bool], !visible);
    });
  }

  setAppearance(view, dark) {
    const look = mac.string(dark ? "NSAppearanceNameDarkAqua" : "NSAppearanceNameAqua");
    mac.send(view, "setAppearance:", [Id], mac.send(mac.class("NSAppearance"), "appearanceNamed:", [Id], look));
  }

  discard(view) {
    mac.send(view, "removeFromSuperview");
    mac.send(view, "release");
  }

  remove() {
    if (this.root) {
      const views = [...this.glass, this.front, this.bar, this.root, this.material, this.backdrop].filter(Boolean);
      this.root = null;
      mac.still(() => {
        this.copy?.discard();
        views.forEach(view => this.discard(view));
      });
    }
  }
}
