/* The bar as a pane of glass above the page.
 *
 * It takes its color from the page and lets through what has been scrolled out of
 * view above it. The page itself is not touched: its process draws a small picture of
 * the page around its upper edge (page.sys.mjs), and the bar shows the part behind it
 * blurred and tinted. While the page scrolls, the picture only has to move. As long as
 * something in it moves by itself, for example a video, there is a new one for every frame.
 *
 * Firefox scrolls a page without waiting for its scripts. A busy page therefore reports its
 * position too late, and the bar follows the movements of the wheel or the fingers instead.
 *
 * All numbers were measured in Safari 27.2 on 150 test pages, in light and dark mode.
 */

import { LiquidGlass } from "chrome://kalahari/content/liquid-glass.sys.mjs";
import { PageStrip } from "chrome://kalahari/content/page-strip.sys.mjs";
import { StartPage } from "chrome://kalahari/content/start-page.sys.mjs";
import { STYLE, isFlat } from "chrome://kalahari/content/style.sys.mjs";
import { MESSAGE, settings as shots, source } from "chrome://kalahari/content/page.sys.mjs";

// Everything in front of the strip, where each button has its own capsule.
const SINGLE = "#nav-bar-customization-target > :has(~ #urlbar-container), #TabsToolbar-customization-target > :has(~ #tabbrowser-tabs)";

// Safari's bar takes the color of a header that a website keeps at the top, and is opaque
// then. Only in dark mode, light headers are ignored. With this setting in about:config, the
// bar is never opaque.
const ALWAYS = "kalahari.glass.always";

// Firefox marks the page with this attribute while a sidebar opens or closes.
const MOVING = "sidebar-ongoing-animations";

const settings = {
  tint: 0.83, // share of the bar's own color, the rest is the page behind it
  lift: 9.6, // the bar is this much lighter than the page (0 to 255)
  blur: 6.5, // px
  saturation: 1.14,
  fade: 200, // ms from one color to the next, while the page remains the same
  fresh: 300, // ms after the arrival of another page in which its colors appear without a fade
  ahead: 8, // ms by which the position on the screen is newer than the one in a report
  delay: 16, // ms until a movement is visible on the screen
  ask: { still: 350, background: 1000 }, // ms between requests for news from the page
  look: 50, // ms between changes of the colors that depend on the picture
  brief: 50, // ms between drawings of the bar while macOS moves the page behind it
  rest: 150, // ms without a movement, after which the reported position of a page is reliable
  close: 40, // px that a page can have moved since its report, so that its place is still certain
  track: 500, // ms after a movement in which every frame counts
  patience: 400, // ms until the bar changes in any case after a change of the tab
  opaque: 0.75, // from this alpha on (in steps of 1/255), the header of a website counts as opaque
  liquidGlass: true, // buttons drawn by macOS
  growth: { single: 1.5, group: 0.25 }, // px on each side while a button is pressed
};

// What is known about a page: the permanent key of its browser -> its last report. A
// tab keeps this key when it moves to another window.
const views = new WeakMap();

// The last picture of each page in the same way, so that a tab has one as soon as it is selected.
const pictures = new WeakMap();

// Height of the address field and the buttons, if the tabs have a row of their own.
const ROW = 36;

// The space between the strip and the buttons after it, as in style.css (--ct-strip-gap).
const GAP = 8;

// What Safari shows above the top of a page, in light and dark mode.
const EMPTY = { light: [255, 255, 255], dark: [30, 30, 30] };

// The home page, through which the desktop shines: how much white makes the bar lighter, and the
// color that the tabs and buttons follow, since nobody knows what is behind the window.
const START = {
  light: { alpha: 0.2, color: [235, 235, 234] },
  dark: { alpha: 0.04, color: [62, 62, 65] },
};

const mix = (from, to, share) => from.map((value, i) => value + (to[i] - value) * share);
const luma = ([red, green, blue]) => 0.299 * red + 0.587 * green + 0.114 * blue;
// Safari tells light from dark colors in this way.
const isLight = ([red, green, blue]) => 0.2126 * red + 0.7152 * green + 0.0722 * blue >= 127.5;
const css = color => `rgb(${color.map(Math.round).join(" ")})`;

/* macOS mixes colors in the wide color space of the display, which makes a visible
 * difference for strong colors. wide() translates into Display P3, narrow() back. */
const convert = matrix => color => {
  const linear = color.map(value => (value / 255 <= 0.04045 ? value / 255 / 12.92 : ((value / 255 + 0.055) / 1.055) ** 2.4));
  return matrix.map(row => {
    const value = Math.min(1, Math.max(0, row.reduce((sum, factor, i) => sum + factor * linear[i], 0)));
    return 255 * (value <= 0.0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - 0.055);
  });
};
const wide = convert([
  [0.8225, 0.1775, 0],
  [0.0332, 0.9668, 0],
  [0.0171, 0.0724, 0.9105],
]);
const narrow = convert([
  [1.2249, -0.2249, 0],
  [-0.0421, 1.0421, 0],
  [-0.0196, -0.0786, 1.0982],
]);

/* A Gaussian blur of size "sigma", as weights for the distances 0, 1, 2, … */
const kernel = sigma => {
  const weights = Array.from({ length: Math.ceil(3 * sigma) + 1 }, (_, i) => Math.exp(-(i ** 2) / (2 * sigma ** 2)));
  const sum = 2 * weights.reduce((total, weight) => total + weight) - weights[0];
  return weights.map(weight => weight / sum);
};

/* Blurs a picture from top to bottom, and turns it at the same time. Two calls therefore
 * blur it in both directions. Beyond its edges, a picture continues with its last pixels. */
const blur = (from, to, height, width, weights) => {
  to.fill(0);
  const row = width * 4;
  for (let y = 0; y < height; y++) {
    for (let k = 0; k < weights.length; k++) {
      const weight = k ? weights[k] : weights[k] / 2;
      let before = Math.max(0, y - k) * row;
      let after = Math.min(height - 1, y + k) * row;
      let target = y * 4;
      for (let x = 0; x < width; x++) {
        to[target] += weight * (from[before] + from[after]);
        to[target + 1] += weight * (from[before + 1] + from[after + 1]);
        to[target + 2] += weight * (from[before + 2] + from[after + 2]);
        to[target + 3] += weight * (from[before + 3] + from[after + 3]);
        before += 4;
        after += 4;
        target += height * 4;
      }
    }
  }
  return to;
};

export class PageGlass {
  constructor(bar) {
    this.bar = bar;
    this.window = bar.window;
    this.document = bar.document;
    this.root = bar.root;
    this.gBrowser = bar.gBrowser;
    this.toolbox = bar.toolbox;
    this.reports = 0; // from the visible page, which needs a frame for each one

    const box = bar.html("div", "ct-glass", this.toolbox);
    this.toolbox.prepend(box);
    this.canvas = bar.html("canvas", "ct-page", box);
    this.context = this.canvas.getContext("2d");
    this.picture = null; // the last picture of the page, and where it belongs
    this.large = null; // the same, but larger and older
    this.wheel = { moves: [], factor: 1, isTrusted: false };
    this.isFlat = isFlat();
    this.native = settings.liquidGlass && !this.isFlat ? LiquidGlass.create(this.window) : null;
    // The page behind the bar, moved by macOS or Firefox together with the page itself.
    const pageBounds = () => this.window.windowUtils.getBoundsWithoutFlushing(this.gBrowser.selectedBrowser);
    this.mirror = this.native ? this.native.mirrorPage(settings) : new PageStrip(bar, box, pageBounds);
    this.moved = 0; // time of the last movement of the page
    this.pace = 0; // its last speed in px per ms
    // On Linux, the window itself is transparent, and the stylesheet provides the material.
    this.isClear = !this.native && !this.isFlat && this.window.matchMedia("(-moz-gtk-csd-transparency-available)").matches;
    this.start = this.native || this.isClear ? new StartPage(this, () => this.drawTogether()) : null;
    this.watch();
    this.draw();
  }

  watch() {
    const { window, gBrowser, bar } = this;
    window.messageManager.addMessageListener(MESSAGE, ({ target, data }) => {
      const last = views.get(target.permanentKey);
      views.set(target.permanentKey, data);
      if (target == gBrowser.selectedBrowser) {
        this.compare(last, data);
        if (last?.id != data.id || last.y != data.y) {
          this.track();
        }
        this.reports++;
        this.start?.arrive();
        if (this.isMirrored && last?.id == data.id && this.isAlike(last, data)) {
          this.drawLater();
        } else {
          this.update();
        }
        const isResized = last?.id == data.id && last.width != data.width;
        if (this.wantsPictures != this.canSee(data) || isResized) {
          this.ask();
        }
      }
    });
    window.messageManager.addMessageListener(MESSAGE + ":picture", ({ target, data }) => {
      if (!data.isLarge) {
        pictures.set(target.permanentKey, data);
      }
      if (target == gBrowser.selectedBrowser) {
        this[data.isLarge ? "large" : "picture"] = data;
        this.isMirrored ? this.drawBriefly() : this.update();
      }
    });
    // Only the pages in tabs count, and not the panels of extensions or the sidebar.
    window.getGroupMessageManager("browsers").loadFrameScript(source(), true);
    window.addEventListener("wheel", event => this.follow(event), { capture: true, passive: true, mozSystemGroup: true });
    bar.tabs.addEventListener("TabSelect", ({ detail }) => {
      this.wheel = { moves: [], factor: 1, isTrusted: false };
      this.picture = pictures.get(gBrowser.selectedBrowser.permanentKey);
      this.large = null;
      detail.previousTab?.linkedBrowser?.messageManager?.sendAsyncMessage(MESSAGE, { bar: null });
      this.ask();
      this.waitForPage();
    });
    gBrowser.tabpanels.addEventListener("select", ({ target }) => target == gBrowser.tabpanels && window.queueMicrotask(() => this.showPage()));
    gBrowser.tabpanels.addEventListener("TabSwitched", () => this.showPage());
    const wait = () => {
      this.timer = window.setTimeout(
        () => {
          if (window.document.visibilityState == "visible" && !window.isFullyOccluded) {
            // The colors of a page change less often than its content.
            this.turn = !this.turn;
            this.ask(this.turn);
          }
          wait();
        },
        window.document.hasFocus() ? settings.ask.still : settings.ask.background
      );
    };
    wait();
    // The mirror has to go before the views that contain it. The documents inside of the window,
    // for example those of the sidebar, also arrive here when they end.
    window.addEventListener(
      "unload",
      ({ target }) => {
        if (target == window.document) {
          window.clearTimeout(this.timer);
          this.mirror?.remove();
          this.mirror = null;
        }
      },
      true
    );

    // Whatever changes the size of the bar or the places of the buttons.
    const draw = () => this.draw();
    const sizes = new window.ResizeObserver(draw);
    sizes.observe(this.toolbox);
    sizes.observe(this.gBrowser.tabbox); // a sidebar makes room or takes it
    new window.MutationObserver(() => this.followSidebar()).observe(this.gBrowser.tabbox, { attributeFilter: [MOVING] });
    const places = new window.ResizeObserver(() => this.placeButtons());
    for (const id of ["TabsToolbar", "tabbrowser-tabs", "nav-bar-customization-target", "PanelUI-button"]) {
      places.observe(this.document.getElementById(id));
    }
    const changes = new window.MutationObserver(() => this.placeButtons());
    changes.observe(this.document.getElementById("nav-bar"), {
      attributeFilter: ["disabled", "hidden"],
      childList: true,
      subtree: true,
    });
    new window.MutationObserver(draw).observe(this.root, {
      attributeFilter: ["lwtheme", "lwtheme-brighttext", "style", "customizing", "inFullscreen", "inDOMFullscreen", "sizemode"],
    });
    window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", draw);

    // Liquid Glass appears from the next window on, everything else at once.
    const restyle = () => {
      this.isFlat = isFlat();
      this.look = null;
      this.draw();
      this.placeButtons();
      this.ask();
    };
    Services.prefs.addObserver(STYLE, restyle);
    window.addEventListener("unload", () => Services.prefs.removeObserver(STYLE, restyle), { once: true });

    // While the menu bar is visible in fullscreen, the bar moves down.
    const follow = () => {
      this.toolbox.getBoundingClientRect(); // brings the layout up to date
      this.draw();
    };
    new window.MutationObserver(follow).observe(this.toolbox, { attributeFilter: ["class"] });
    if (this.native) {
      this.watchPress();
    }
  }

  /* The capsule of a button grows while it is pressed, as long as the pointer is
   * on the button and until its menu opens. */
  watchPress() {
    const { window, toolbox, native } = this;
    let held = null;
    const update = () => {
      const single = held?.closest(SINGLE);
      native.press(held?.matches(":hover") ? single?.id || "group" : null);
    };
    toolbox.addEventListener(
      "mousedown",
      ({ button, target }) => {
        held = button == 0 ? target.closest?.(".toolbarbutton-1:not([disabled])") : null;
        if (held?.closest("#stop-reload-button, #urlbar, #PersonalToolbar")) {
          held = null;
        }
        update();
      },
      true
    );
    window.addEventListener("mousemove", () => held && update(), true);
    for (const type of ["mouseup", "dragend", "popupshown", "blur"]) {
      window.addEventListener(
        type,
        () => {
          held = null;
          update();
        },
        true
      );
    }
  }

  /* After a change of the tab, Firefox shows the previous page until the new one is ready.
   * The bar waits as well, and then changes in the same frame as the page. */
  waitForPage() {
    this.isWaiting = true;
    this.window.clearTimeout(this.waiting);
    this.waiting = this.window.setTimeout(() => this.showPage(), settings.patience);
  }

  showPage() {
    if (this.isWaiting) {
      this.isWaiting = false;
      this.window.clearTimeout(this.waiting);
      this.drawTogether();
      this.track(false);
    }
  }

  /* A swipe leaves this page. Its layers are empty before the next page reports anything, and
   * until then the last picture takes their place. */
  leave() {
    this.left = this.view(this.gBrowser.selectedBrowser)?.id;
    this.draw();
  }

  /* The swipe is over. The page could still be the same. */
  stay() {
    if (this.left !== undefined) {
      this.left = undefined;
      this.draw();
    }
  }

  /* The bar, the tabs, the buttons and the page, all in one frame. */
  drawTogether() {
    this.together(() => {
      this.adapted = 0; // the tabs and buttons do not wait either
      this.draw();
    });
  }

  together(change) {
    this.native && this.isNative() ? this.native.together(change) : change();
  }

  /* The script itself moves the page, and the bar follows in the same frame. */
  move(isMoving) {
    this.isFollowing = false;
    this.gBrowser.selectedBrowser.getBoundingClientRect(); // brings the layout up to date
    this.together(() => this.draw());
    this.isFollowing = isMoving;
    isMoving || this.track(false); // Firefox replaces the layers of the page a few frames later
  }

  /* While a sidebar opens or closes, Firefox moves the page without a new layout. */
  followSidebar() {
    if (this.isFollowing) {
      return;
    }
    const { tabbox } = this.gBrowser;
    let isLast = false;
    const locate = () => this.gBrowser.selectedBrowser.getBoundingClientRect(); // for the next frame
    const next = () => {
      // macOS shows the changed layers one frame earlier than Firefox shows the page. As such,
      // they receive the place of the page in the previous frame, also once after the end.
      this.isFollowing = false;
      this.draw();
      locate();
      const isMoving = tabbox.hasAttribute(MOVING);
      this.isFollowing = isMoving || !isLast;
      isLast = !isMoving;
      this.isFollowing ? this.window.requestAnimationFrame(next) : this.track(false);
    };
    // Firefox has just measured where the page will be in the end. A drawing at this moment
    // would jump there.
    this.isFollowing = true;
    locate();
    this.window.requestAnimationFrame(next);
  }

  /* Whether anything of the page can be seen through the bar. */
  canSee(view) {
    return this.bar.enabled && this.colors(view).alpha < 1;
  }

  /* The page reports by itself while it scrolls. This is for everything else. As long as
   * these requests arrive, the page also sends pictures. */
  ask(colors = true) {
    const browser = this.gBrowser.selectedBrowser;
    const { bounds, page } = this.places(browser);
    this.wantsPictures = this.canSee(this.view(browser));
    const bar = this.wantsPictures && page.width ? { above: page.top - bounds.y, width: page.width, height: bounds.height } : null;
    browser.messageManager?.sendAsyncMessage(MESSAGE, { colors, bar });
  }

  parse(color) {
    const { r, g, b, a } = this.window.InspectorUtils.colorToRGBA(color) || { r: 0, g: 0, b: 0, a: 0 };
    return { color: [r, g, b], alpha: a };
  }

  /* Puts translucent layers on top of a color. The first one is in front. */
  flatten(layers, behind) {
    return layers.reduceRight((below, layer) => {
      const { color, alpha } = this.parse(layer);
      return mix(below, color, alpha);
    }, behind);
  }

  /* The color of a website's own header, or null. A header that is almost opaque counts as
   * opaque, whereas others are mixed with the color of the page. If the header blurs what is
   * behind it, or has several colors, Safari takes the color of the page alone. */
  header(header, page) {
    const { layers = [], isBlurred, isVeil } = header || {};
    if (isBlurred) {
      return page;
    }
    const alpha = 1 - layers.reduce((share, layer) => share * (1 - this.parse(layer).alpha), 1);
    if (alpha == 0) {
      return null;
    }
    const color = this.flatten(layers, page);
    const isMixed = isVeil || Math.round(alpha * 255) / 255 < settings.opaque;
    return isMixed ? color : color.map((value, i) => Math.min(255, Math.max(0, page[i] + (value - page[i]) / alpha)));
  }

  /* The last report of a page. The home page is visible before its own report arrives, and
   * what the page before it has reported does not apply any more. */
  view(browser) {
    const view = views.get(browser.permanentKey);
    const isOwn = view?.id == browser.browsingContext?.currentWindowGlobal?.innerWindowId;
    return isOwn || !this.start?.isSelected ? view : null;
  }

  /* The colors for the current page:
   *   tint, alpha   the bar's own color, and how much it covers
   *   empty         what lies behind it above the top of the page
   *   page          the color of the page, wherever nothing else is known
   *   top           the resulting color at the top of the page
   *   dark          light text on a dark bar */
  colors(view) {
    const { root } = this;
    const always = Services.prefs.getBoolPref(ALWAYS, false);
    const share = this.isFlat ? 1 : settings.tint;
    if (this.start?.isSelected && this.hasMaterial() && !view?.wallpaper) {
      const dark = view?.isStyled ? view.isDark : this.window.matchMedia("(prefers-color-scheme: dark)").matches;
      const { alpha, color } = START[dark ? "dark" : "light"];
      const white = [255, 255, 255];
      return { tint: white, alpha, empty: white, page: white, top: white, dark, home: color };
    }
    const system = this.window.matchMedia("(-moz-system-dark-theme)").matches ? "dark" : "light";
    const page = view && this.flatten(view.page, view.isDark ? [28, 27, 34] : [255, 255, 255]);
    const header = view && this.header(view.header, page);
    const isOpaque = header && !always && (system == "light" || !isLight(header));
    const theme = root.hasAttribute("lwtheme") && this.window.getComputedStyle(root).getPropertyValue("--lwt-accent-color");
    if (theme) {
      // A theme, for example from Adaptive Tab Bar Colour, has the say.
      const { color } = this.parse(theme);
      const alpha = isOpaque ? 1 : share;
      return { tint: color, alpha, empty: color, page: page || color, top: color, dark: root.hasAttribute("lwtheme-brighttext") };
    }
    const empty = EMPTY[system];
    if (!view) {
      return this.last || { tint: empty, alpha: share, empty, page: empty, top: empty, dark: system == "dark" };
    }
    if (isOpaque) {
      return { tint: header, alpha: 1, empty, page, top: header, dark: !isLight(header) };
    }
    const own = header || page;
    const isDark = !isLight(own);
    const base = system == "dark" && !isDark ? empty : own;
    if (!this.bar.isCompact || this.isFlat) {
      // Here, the bar has exactly the color of the page.
      return { tint: base, alpha: share, empty: base, page, top: base, dark: isDark || system == "dark" };
    }
    const lifted = wide(base).map(value => Math.min(255, value * 0.995 + settings.lift));
    return {
      tint: narrow(lifted),
      alpha: settings.tint,
      empty,
      page,
      top: narrow(mix(wide(empty), lifted, settings.tint)),
      dark: isDark || system == "dark",
    };
  }

  /* What lies behind a page that has no background of its own. The material of the home page
   * lets the desktop through, and only its approximate color is known. */
  get groundColor() {
    return this.isHome ? this.shown.home : null;
  }

  get ground() {
    return this.isHome ? css(this.shown.home) : "white";
  }

  /* Fades from the previous colors to the current ones. */
  faded(colors, view) {
    const now = this.window.performance.now();
    const key = JSON.stringify(colors);
    if (view && view.id != this.colored?.id) {
      this.colored = { id: view.id, since: now };
    }
    if (key != this.key) {
      // The colors of another page and the material of the home page appear at once, like the
      // page itself.
      const isNew = now - this.colored?.since < settings.fresh;
      this.from = this.key && !isNew && !colors.home == !this.shown.home ? this.shown : colors;
      this.key = key;
      this.changed = now;
    }
    const share = Math.min(1, (now - this.changed) / settings.fade);
    const eased = 1 - (1 - share) ** 3;
    this.fading = share < 1;
    this.shown = {
      ...colors,
      tint: mix(this.from.tint, colors.tint, eased),
      empty: mix(this.from.empty, colors.empty, eased),
      top: mix(this.from.top, colors.top, eased),
      alpha: this.from.alpha + (colors.alpha - this.from.alpha) * eased,
      // The text changes in the middle of the way, where it can be read on both sides.
      dark: eased < 0.5 ? this.from.dark : colors.dark,
      // The strip is darker than a light bar, and lighter than a dark one.
      darkness: (this.from.darkness ?? +this.from.dark) * (1 - eased) + colors.dark * eased,
    };
    return this.shown;
  }

  /* The place of the bar. On the home page, the bookmarks below it belong to the page. */
  bounds() {
    const boundsOf = element => this.window.windowUtils.getBoundsWithoutFlushing(element);
    const { x, y, width, height } = boundsOf(this.toolbox);
    const bookmarks = this.isHome ? boundsOf(this.document.getElementById("PersonalToolbar")).height : 0;
    return { x, y, width, height: height - bookmarks };
  }

  /* A movement of the wheel or the fingers, which Firefox receives before the page does. */
  follow({ target, deltaMode, deltaY, timeStamp, ctrlKey, shiftKey, altKey }) {
    const { window, wheel } = this;
    if (target != this.gBrowser.selectedBrowser || !deltaY || ctrlKey) {
      return;
    }
    if (deltaMode == 1 && !shiftKey && !altKey && this.isMirrored && this.mirror.isOwn) {
      this.glideBy(deltaY);
    }
    if (deltaMode != 0) {
      return;
    }
    wheel.moves.push({ time: window.performance.timeOrigin + timeStamp, by: deltaY });
    this.track();
    if (wheel.isTrusted && !this.isMirrored) {
      this.drawSoon();
    }
  }

  /* A step of a mouse wheel, after which Firefox moves the page by a curve. */
  glideBy(lines) {
    const { gBrowser, mirror } = this;
    const view = this.view(gBrowser.selectedBrowser);
    if (view) {
      const zoom = this.zoom(view, mirror.layers.page());
      mirror.glideBy(lines, { zoom, end: view.end * zoom });
      this.track();
    }
  }

  /* News from the page. While it scrolls, the next frame shows them anyway. */
  update() {
    if (this.wheel.isTrusted && this.wheel.moves.length && !this.isMirrored) {
      this.drawSoon();
    } else {
      this.draw();
    }
  }

  /* Whether two reports of a page only differ in the position. */
  isAlike(...views) {
    const [one, other] = views.map(({ x, y, end, time, ...rest }) => JSON.stringify(rest));
    return one == other;
  }

  /* As long as macOS moves the page behind the bar, a movement only changes the colors of the
   * tabs and buttons a little. Each drawing would take time away from the page. */
  drawLater() {
    this.later ??= this.window.setTimeout(() => {
      this.later = null;
      this.drawBriefly();
    }, settings.brief);
  }

  /* Without the places of the buttons, which do not depend on the page. */
  drawBriefly() {
    this.isBrief = this.isMirrored;
    this.draw();
    this.isBrief = false;
  }

  /* While the page moves, macOS moves its mirror. It only has to know new tiles in time. */
  track(isMovement = true) {
    if (isMovement) {
      this.moved = Date.now();
    }
    this.trackedUntil = Date.now() + settings.track;
    if (this.mirror && !this.isTracking) {
      this.isTracking = true;
      const next = () => {
        if (Date.now() > this.trackedUntil || !this.bar.enabled || !this.mirroredId || !this.mirror) {
          this.isTracking = false;
          this.draw();
          return;
        }
        // While a sidebar moves, somebody else already draws every frame.
        if (!this.isFollowing) {
          this.atOnce(() => {
            if (this.isMirrored) {
              this.isMirrored = this.followPage();
            }
            this.isMirrored || this.draw();
          });
        }
        this.window.requestAnimationFrame(next);
      };
      this.window.requestAnimationFrame(next);
    }
  }

  /* Shows the mirror of the page behind the bar if macOS and Firefox allow it. Otherwise, the
   * script draws the bar as before. */
  mirrorPage(view, colors, pictures) {
    const { mirror } = this;
    if (!mirror) {
      return false;
    }
    const canMove = mirror.isOwn ? this.bar.enabled && !this.isFlat : this.isNative();
    const isPossible = mirror.layers.enabled && canMove && !!view && view.id != this.left && !colors.home && colors.alpha < 1;
    const id = isPossible ? view.id : null;
    if (id != this.mirroredId || !isPossible) {
      this.mirroredId = id;
      mirror.forget();
    }
    if (isPossible) {
      mirror.setPictures(pictures.map(picture => this.describe(picture)));
    }
    return isPossible && this.followPage();
  }

  followPage() {
    const { window, gBrowser, mirror, moved } = this;
    try {
      const view = this.view(gBrowser.selectedBrowser);
      const page = window.windowUtils.getBoundsWithoutFlushing(gBrowser.selectedBrowser);
      const scroll = (mirror.isOwn ? this.predicted(view) : view.y) * this.zoom(view, page) * mirror.layers.scale;
      return mirror.follow(scroll, { moved, reported: view.time, isClose: this.isClose(view) });
    } catch (error) {
      console.error("Kalahari: mirror", error);
      this.mirror = null;
      mirror.remove();
      return false;
    }
  }

  /* Whether the page can hardly have moved since its last report. */
  isClose(view) {
    const { moves, factor } = this.wheel;
    const isRecent = move => move.time > view.time - settings.ahead;
    const by = moves.filter(isRecent).reduce((sum, move) => sum + move.by, 0) * factor;
    return Math.max(Math.abs(by), this.pace * (Date.now() - view.time)) < settings.close;
  }

  /* A picture of the page for macOS, with its place in points. It is always as wide as the page,
   * even if it is still the one from before a change of the width. drawLively() only returns
   * what moves by itself. */
  describe(picture) {
    const { id, time, first, last, columns, isLarge, mask, pixels } = picture;
    const { layers } = this.mirror;
    const size = layers.scale / shots.scale;
    const draw = part => {
      const data = new Uint8ClampedArray(pixels);
      for (let i = 3; i < data.length; i += 4) {
        const share = part && !part[i >> 2] ? 0 : data[i] / 255;
        if (share < 1) {
          data[i - 3] *= share;
          data[i - 2] *= share;
          data[i - 1] *= share;
          data[i] *= part && !share ? 0 : 1;
        }
      }
      return { data, width: columns, height: last - first };
    };
    return {
      id: [id, time, first, isLarge].join(),
      y: first * size,
      width: layers.page().width,
      height: (last - first) * size,
      sharp: { pixels, columns, rows: last - first },
      draw: () => draw(),
      drawLively: mask && !isLarge ? () => draw(mask) : null,
    };
  }

  /* The average color of the bar, which the tabs and buttons follow. */
  average({ tint, alpha, top, empty, page }, picture, area) {
    if (!area) {
      return top;
    }
    const sum = [0, 0, 0];
    const [from, to] = [Math.round(area.top * area.ratio), Math.max(Math.round(area.bottom * area.ratio), Math.round(area.top * area.ratio) + 1)];
    const { pixels, first = 0, last = 0, columns = 1 } = picture || {};
    for (let row = from; row < to; row++) {
      const ground = row < 0 ? empty : page;
      for (let x = 0; x < columns; x++) {
        const i = ((row - first) * columns + x) * 4;
        const share = row >= first && row < last ? pixels[i + 3] / 255 : 0;
        for (let c = 0; c < 3; c++) {
          sum[c] += ground[c] + (share ? (pixels[i + c] - ground[c]) * share : 0);
        }
      }
    }
    return sum.map((value, c) => mix([value / columns / (to - from)], [tint[c]], alpha)[0]);
  }

  /* One drawing for each frame, as long as there are movements that are not visible yet. */
  drawSoon() {
    if (!this.isMoveQueued) {
      this.isMoveQueued = true;
      this.window.requestAnimationFrame(() => {
        this.isMoveQueued = false;
        this.draw();
        if (this.wheel.isTrusted && this.wheel.moves.some(move => !this.isVisible(move))) {
          this.drawSoon();
        }
      });
    }
  }

  isVisible({ time }) {
    return time <= Date.now() - settings.delay;
  }

  /* Whether the page has really moved in this way, for the whole page or only a part of it
   * can scroll. Settings of Firefox can also make each movement larger or smaller. */
  compare(last, view) {
    const { wheel } = this;
    this.pace = last?.id == view.id ? Math.abs(view.y - last.y) / Math.max(4, view.time - last.time) : 0;
    const isRecent = move => move.time > view.time - settings.ahead;
    const by = wheel.moves.filter(move => !isRecent(move)).reduce((sum, move) => sum + move.by, 0);
    wheel.moves = wheel.moves.filter(isRecent);
    if (last?.id != view.id) {
      wheel.isTrusted = false;
    } else if (Math.abs(by) > 3) {
      const factor = (view.y - last.y) / by;
      const isAtEnd = view.y < 1 || view.y > view.end - 1;
      if (factor > 0.15 && factor < 8) {
        wheel.factor = wheel.isTrusted ? 0.8 * wheel.factor + 0.2 * factor : factor;
        wheel.isTrusted = true;
      } else if (!isAtEnd) {
        wheel.isTrusted = false;
      }
    }
  }

  /* Where the page is on the screen by now. */
  position(view) {
    if (this.isMirrored && this.mirroredId == view.id) {
      const { offset, layers } = this.mirror;
      const page = this.window.windowUtils.getBoundsWithoutFlushing(this.gBrowser.selectedBrowser);
      return offset / layers.scale / this.zoom(view, page);
    }
    return this.predicted(view);
  }

  /* The last position in a report, and the movements since then. */
  predicted(view) {
    const { moves, factor, isTrusted } = this.wheel;
    if (!isTrusted || !moves.length) {
      return view.y;
    }
    const by = moves.filter(move => this.isVisible(move)).reduce((sum, move) => sum + move.by, 0) * factor;
    return Math.min(Math.max(view.y, view.end), Math.max(0, view.y + by));
  }

  places(browser) {
    return { bounds: this.bounds(), page: this.window.windowUtils.getBoundsWithoutFlushing(browser) };
  }

  /* How much larger than its own measurements a page is displayed. The widths show this more
   * exactly than Firefox does, except while a sidebar opens or closes, because the page has
   * not reported its new width at this time. */
  zoom(view, page) {
    const zoom = page.width / view.width;
    const { fullZoom } = this.gBrowser.selectedBrowser;
    return Math.abs(zoom / fullZoom - 1) < 0.01 ? zoom : fullZoom;
  }

  /* The part of the page that lies behind the bar, or null if the bar covers it anyway. */
  behind({ bounds, page }, view, colors) {
    const position = view ? this.position(view) : 0;
    if (!(position > 0.5) || colors.alpha == 1 || !page.width) {
      return null;
    }
    const zoom = this.zoom(view, page);
    const top = position - (page.top - bounds.y) / zoom;
    return { id: view.id, x: view.x, width: view.width, ratio: shots.scale * zoom, top, bottom: top + bounds.height / zoom };
  }

  /* Shows what is known right now. This never waits for the page. While a sidebar moves, news
   * have to wait for the next frame, because the bar would be ahead of the page otherwise. */
  draw() {
    if (this.bar.enabled && !this.isWaiting && !this.isFollowing) {
      this.atOnce(() => this.drawNow());
    }
  }

  /* macOS receives all changes of its views together. */
  atOnce(change) {
    this.native ? this.native.atOnce(change) : change();
  }

  drawNow() {
    const { window } = this;
    const browser = this.gBrowser.selectedBrowser;
    const view = this.view(browser);
    const colors = this.colors(view);
    if (!colors.home) {
      this.last = colors;
    }
    this.isHome = !!colors.home;
    if (this.isHome || !this.start?.isLeaving) {
      this.isHome ? this.root.setAttribute("ct-start", colors.dark ? "dark" : "light") : this.root.removeAttribute("ct-start");
      this.native?.showBackdrop(this.isHome, colors.dark);
    }
    const places = this.places(browser);
    const area = this.behind(places, view, colors);
    // While the size of the page changes, its last pictures are closer to the truth than none.
    const known = [this.large, this.picture].filter(one => area && one?.id == area.id);
    const fitting = known.filter(one => this.fits(one, area));
    const pictures = fitting.length ? fitting : known;
    const [picture] = pictures.toReversed().sort((one, other) => this.missing(one, area) - this.missing(other, area));
    if (picture) {
      area.ratio = picture.ratio;
    }
    const shown = this.faded(colors, view);
    this.isMirrored = this.mirrorPage(view, shown, pictures);
    this.mirror?.show?.(this.isMirrored);
    if (this.isMirrored) {
      this.painted = null;
      this.adapt(this.average(shown, picture, area), shown);
      this.mirror.paint(shown, places.bounds, this.look.color);
    } else {
      this.paint(shown, picture, area, places);
    }
    this.native?.raise(this.isMirrored);
    if (!this.isBrief || !this.isMirrored) {
      this.placeButtons();
    }
    if (this.fading && !this.isFadeQueued) {
      this.isFadeQueued = true;
      window.requestAnimationFrame(() => {
        this.isFadeQueued = false;
        this.draw();
      });
    }
  }

  fits(picture, area) {
    return !!area && picture?.id == area.id && picture.x == area.x && picture.width == area.width && Math.abs(picture.ratio - area.ratio) < 1e-6;
  }

  /* How much of the area is not on the picture, in rows of the picture. */
  missing({ first, last, ratio }, { top, bottom }) {
    return Math.max(0, first - Math.max(0, Math.floor(top * ratio))) + Math.max(0, Math.ceil(bottom * ratio) - last);
  }

  /* The bar has only a few rows of pixels, which macOS or Firefox enlarge. A script is faster
   * for them than a canvas, and the browser has to do this for every frame. */
  paint(colors, picture, area, { bounds, page }) {
    const isNative = this.isNative();
    const key = [picture?.time, picture?.first, area?.top, bounds.width, bounds.height, page.left, isNative, JSON.stringify(colors)].join();
    if (key == this.painted) {
      return;
    }
    this.painted = key;
    const { tint, alpha, top, dark, home } = colors;
    const columns = Math.max(1, Math.round(bounds.width * shots.scale));
    const rows = Math.max(1, Math.round(bounds.height * shots.scale));
    const data = new Uint8ClampedArray(columns * rows * 4);
    const sum = [0, 0, 0];
    if (!area) {
      // macOS expects the colors of a translucent picture multiplied with their share.
      const color = home ? tint.map(value => value * alpha) : top;
      for (let i = 0; i < data.length; i++) {
        data[i] = i % 4 == 3 ? (home ? 255 * alpha : 255) : color[i % 4];
      }
      color.forEach((value, i) => (sum[i] = value * columns * rows));
    } else {
      const width = picture ? picture.columns : 1;
      const behind = this.blurred(picture, area, rows, width, colors);
      const share = 1 - alpha;
      const seen = home ? 1 - settings.tint : 1;
      const more = settings.saturation;
      const scale = bounds.width / columns;
      for (let x = 0; x < columns; x++) {
        const column = Math.floor(((x + 0.5) * scale - page.left) * shots.scale);
        const source = Math.min(width - 1, Math.max(0, column)) * 4;
        for (let y = 0; y < rows; y++) {
          const from = y * width * 4 + source;
          const to = (y * columns + x) * 4;
          const gray = 0.213 * behind[from] + 0.715 * behind[from + 1] + 0.072 * behind[from + 2];
          for (let c = 0; c < 3; c++) {
            const value = Math.min(255, Math.max(0, gray + (behind[from + c] - gray) * more));
            data[to + c] = value * seen * share + tint[c] * alpha;
            sum[c] += data[to + c];
          }
          data[to + 3] = behind[from + 3] * seen * share + 255 * alpha;
        }
      }
    }
    this.shownPicture = { data, width: columns, height: rows };
    if (isNative) {
      this.native.paint(this.shownPicture);
    } else {
      const { canvas, context } = this;
      if (canvas.width != columns || canvas.height != rows) {
        canvas.width = columns;
        canvas.height = rows;
      }
      const image = new this.window.ImageData(data.slice(), columns, rows);
      if (home) {
        // In contrast to macOS, a canvas expects the full colors.
        data.forEach((value, i) => i % 4 < 3 && (image.data[i] = (value * 255) / Math.max(1, data[i - (i % 4) + 3])));
      }
      context.putImageData(image, 0, 0);
    }
    this.adapt(home || sum.map(value => value / columns / rows), this.shown);
  }

  /* The page behind the bar. As in Safari, the blur only sees this part of the page. */
  blurred(picture, { top, bottom, ratio }, rows, width, { empty, page, home }) {
    const size = rows * width * 4;
    if (this.buffers?.[0].length != size) {
      this.buffers = [new Float32Array(size), new Float32Array(size)];
    }
    const [sharp, turned] = this.buffers;
    sharp.fill(0);
    const step = ((bottom - top) * ratio) / rows; // rows of the picture for each row of the bar
    const start = top * ratio - (picture?.first ?? 0) - 0.5 + step / 2;
    const nothing = [0, 0, 0, 0];
    const add = (target, row, weight) => {
      const ground = home ? nothing : [...(row + (picture?.first ?? 0) < 0 ? empty : page), 255];
      const { pixels, first, last } = picture || { first: 0, last: 0 };
      if (row < 0 || row >= last - first) {
        for (let i = 0; i < width * 4; i++) {
          sharp[target + i] += weight * ground[i & 3];
        }
        return;
      }
      const from = row * width * 4;
      for (let i = 0; i < width * 4; i += 4) {
        const share = pixels[from + i + 3] / 255;
        const rest = 1 - share;
        sharp[target + i] += weight * (pixels[from + i] * share + ground[0] * rest);
        sharp[target + i + 1] += weight * (pixels[from + i + 1] * share + ground[1] * rest);
        sharp[target + i + 2] += weight * (pixels[from + i + 2] * share + ground[2] * rest);
        sharp[target + i + 3] += weight * (255 * share + ground[3] * rest);
      }
    };
    // Between two rows of the picture, the mixture of both is a little blurred already.
    const part = start - Math.floor(start);
    for (let y = 0; y < rows; y++) {
      const row = Math.floor(start + y * step);
      const share = start + y * step - row;
      add(y * width * 4, row, 1 - share);
      if (share > 0) {
        add(y * width * 4, row + 1, share);
      }
    }
    const sigma = settings.blur * shots.scale;
    blur(sharp, turned, rows, width, kernel(Math.sqrt(sigma ** 2 - part * (1 - part))));
    return blur(turned, sharp, width, rows, kernel(sigma));
  }

  /* The tabs and buttons follow the color of the bar in small steps, because Firefox has
   * to style the whole bar again for each of them. */
  adapt(color, { dark, darkness }) {
    const { window } = this;
    window.clearTimeout(this.adapting);
    const wait = (this.adapted || 0) + settings.look - window.performance.now();
    const { look } = this;
    const isNear = (one, other, limit) => Math.abs(one - other) < limit;
    const isSame = look?.dark == dark && isNear(look.darkness, darkness, 0.01) && look.color.every((value, i) => isNear(value, color[i], 0.5));
    if (isSame) {
      return;
    }
    if (wait > 0 && look?.dark == dark) {
      this.adapting = window.setTimeout(() => this.adapt(color, { dark, darkness }), wait);
      return;
    }
    this.adapted = window.performance.now();
    this.look = { color, dark, darkness };
    this.setLook(color, dark, darkness);
  }

  /* Strip, active tab and buttons keep a fixed distance to the color of the bar. */
  setLook(color, dark, darkness) {
    const level = luma(color);
    const between = (light, dark) => light + (dark - light) * darkness;
    const pillLevel = between(Math.min(253, 107 + 0.58 * level), 33.5 + 0.97 * level - 0.00145 * level ** 2);
    const shift = amount => color.map(value => Math.min(255, Math.max(0, value + amount)));
    const { isCompact } = this.bar;
    const strip = isCompact ? shift(between(-23, 25)) : mix(shift(-23), mix(color, [255, 255, 255], 0.1155 + 0.0008 * level), darkness);
    const pill = shift(pillLevel - level);
    const active = isCompact ? pill : shift(pillLevel - level - 7 * darkness);
    const idle = shift(between(-19, isCompact ? 20.5 : 13.5)); // the active tab in an inactive window
    const lighter = amount => pill.map(value => Math.min(255, Math.max(0, value + amount)));
    // The most transparent layer that turns one color into the other.
    const veil = (from, to) => {
      const share = Math.max(0.001, ...from.map((value, i) => (to[i] >= value ? (to[i] - value) / (255.1 - value) : (value - to[i]) / value)));
      return `rgb(${from.map((value, i) => Math.round(value + (to[i] - value) / share)).join(" ")} / ${share.toFixed(3)})`;
    };
    const look = {
      "--ct-bar": css(color),
      "--ct-well": veil(color, strip),
      "--ct-active": veil(strip, active),
      "--ct-idle-shade": veil(active, idle),
      "--ct-button": veil(color, pill),
      "--ct-button-hover": veil(pill, lighter(between(-9, 21))),
      "--ct-button-press": veil(pill, lighter(between(-17, 36))),
      "--ct-edge": `rgb(0 0 0 / ${dark ? Math.max(0.15, 0.55 - 0.0025 * level).toFixed(2) : 0.26})`,
    };
    this.pill = { color: css(pill), scheme: dark ? "dark" : "light" };
    if (this.isFlat) {
      // flat.css contains the other colors.
      for (const property of Object.keys(look)) {
        look[property] = property == "--ct-bar" ? look[property] : "";
      }
    }
    const name = dark ? "dark" : "light";
    for (const [property, value] of Object.entries(look)) {
      if (this.toolbox.style.getPropertyValue(property) != value) {
        this.toolbox.style.setProperty(property, value);
      }
    }
    this.mirror?.fillSides(color);
    if (this.toolbox.getAttribute("ct-look") != name) {
      this.toolbox.setAttribute("ct-look", name);
      this.window.ToolbarIconColor?.inferFromText("nativethemechange", this.window);
    }
  }

  /* ---- Buttons made of real Liquid Glass ------------------------------- */

  /* Whether the desktop can shine through the home page. */
  hasMaterial() {
    const { root } = this;
    const isClear = this.isClear && !this.isFlat && this.bar.enabled && root.hasAttribute("customtitlebar") && !root.hasAttribute("inDOMFullscreen");
    return isClear || this.isNative();
  }

  /* Whether macOS can draw the bar right now. */
  isNative() {
    const { root, toolbox } = this;
    const isMoving =
      toolbox.classList.contains("fullscreen-floating-toolbox") ||
      (root.hasAttribute("inFullscreen") && Services.prefs.getBoolPref("browser.fullscreen.autohide", false));
    return !!this.native && !this.isFlat && this.bar.enabled && root.hasAttribute("customtitlebar") && !root.hasAttribute("inDOMFullscreen") && !isMoving;
  }

  placeButtons() {
    const { native, root, document, window } = this;
    if (!native) {
      return;
    }
    const visible = this.isNative();
    root.toggleAttribute("ct-native", visible);
    native.show(visible);
    if (!visible) {
      return;
    }
    const boundsOf = element => window.windowUtils.getBoundsWithoutFlushing(element);
    const { isCompact, tabs } = this.bar;
    const slot = boundsOf(document.getElementById("urlbar-container"));
    const strip = isCompact ? boundsOf(tabs) : { y: slot.y + (slot.height - ROW) / 2, height: ROW, right: slot.right };
    const row = { y: strip.y, height: strip.height };
    const capsules = [];
    for (const button of document.querySelectorAll(SINGLE)) {
      const { x, right, width } = boundsOf(button);
      if (width && button.matches("toolbarbutton, toolbaritem") && button.id != "stop-reload-button") {
        const last = capsules.at(-1);
        // The stylesheet leaves no gap between buttons that belong together.
        if (last && Math.abs(x - last.x - last.width) < 1) {
          last.width = right - last.x;
          last.buttons.push(button.id);
          last.growth = settings.growth.group;
        } else {
          capsules.push({ x, width, ...row, buttons: [button.id], growth: settings.growth.single });
        }
      }
    }
    // In front of the wide column or the bookmarks, the button follows the system and not the page.
    if (this.bar.column?.hasButton) {
      const button = capsules.find(({ buttons }) => buttons[0] == "sidebar-button");
      button && (button.dark = window.matchMedia("(prefers-color-scheme: dark)").matches);
    }
    if (!isCompact && !root.hasAttribute("privatebrowsingmode")) {
      const { x, width } = boundsOf(document.getElementById("urlbar"));
      capsules.push({ x, width, ...row, buttons: ["urlbar"], growth: 0 });
    }
    const start = strip.right + (isCompact ? GAP : 4);
    const end = boundsOf(document.getElementById("PanelUI-button")).right;
    if (end - start > 8) {
      capsules.push({ x: start, width: end - start, right: true, ...row, buttons: ["group"], growth: settings.growth.group });
    }
    native.place(this.bounds(), capsules, this.toolbox.getAttribute("ct-look") == "dark");
  }
}
