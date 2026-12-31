/* The column of the Vertical layout. The sidebar of Firefox shows the tabs, and Firefox also
 * remembers its width. This module adds what is different in Safari:
 *
 *   - The column is either narrow or has a width between two limits.
 *   - The wide column reaches up to the upper edge of the window, and contains the button of
 *     the sidebar. The other buttons begin after it.
 *   - The button of the sidebar shows the bookmarks, and does not change the column. They
 *     slide in at the edge of the window, and push the column and the page aside.
 *   - The tabs below a closed one glide up. The compositor plays this animation. */

import { BUTTON } from "chrome://kalahari/content/layout.sys.mjs";

// The width in px: narrow with only the icons, or between the two limits. The stylesheet has
// the same numbers. The change happens in the middle between "narrow" and "min".
const WIDTH = { narrow: 52, min: 210, max: 400 };

// The springs measured in Safari, which are critically damped: how much of the way is left
// after a time in ms, for the tabs and for the bookmarks. The movement of the tabs is also an
// easing function. Below, the time in ms in which a closed tab disappears.
const spring = (stiffness, duration) => time => {
  const way = (stiffness * time) / 1000;
  return time < duration ? (1 + way) * Math.exp(-way) : 0;
};
const easing = (left, duration) => {
  const points = Array.from({ length: 27 }, (_, i) => (1 - left((i / 26) * duration)).toFixed(4));
  return { duration, easing: `linear(${points.join(", ")})` };
};
const GLIDE = easing(spring(31, 260), 260);
const SLIDE = spring(20, 400);
const FADE = 60;
const SHRINK = 100;

// From the end of the bookmarks to the start of the button inside of them, and from the end of
// the column to the next button.
const INSIDE = 43;
const AFTER = 9;

// While Firefox calculates the new layout, the bookmarks wait instead of jumping ahead. This is
// the longest step in ms between two frames.
const STEP = 34;

const isBefore = (tab, other) => !!(tab.compareDocumentPosition(other) & 4); // DOCUMENT_POSITION_FOLLOWING

export class TabColumn {
  constructor(bar) {
    this.bar = bar;
    this.window = bar.window;
    this.document = bar.document;
    this.controller = this.window.SidebarController;
    this.column = this.document.getElementById("sidebar-container");
    this.edge = this.document.getElementById("sidebar-launcher-splitter");
    this.box = this.document.getElementById("sidebar-box");
    this.row = this.document.getElementById("nav-bar-customization-target");
    this.shifted = []; // buttons with a place of their own
    this.top = bar.html("div", "ct-side-top", bar.toolbox);
    this.sliding = null; // ends the movement of the bookmarks
    this.places = null; // where everything was before the bookmarks came or went
    this.before = null; // tab -> where it seemed to be before a change
    this.initEdge();
    this.initButton();
    bar.tabs.addEventListener("TabOpen", event => this.remember(event.target, true));
    bar.tabs.addEventListener("TabClose", event => this.remember(event.target, false));
    const sizes = new this.window.ResizeObserver(() => this.update());
    sizes.observe(this.column);
    sizes.observe(this.box);
    sizes.observe(bar.gBrowser.tabbox);
    for (const name of ["show", "hide"]) {
      const { controller } = this;
      const original = controller[name];
      controller[name] = (...args) => {
        this.places = this.isActive ? this.locate() : null;
        this.picture = this.places && !this.box.hidden && this.canSlide ? this.paint() : null;
        return original.apply(controller, args);
      };
    }
    new this.window.MutationObserver(() => this.slide()).observe(this.box, { attributeFilter: ["hidden"] });
  }

  get isActive() {
    return this.bar.enabled && this.bar.isVertical;
  }

  get isWide() {
    return this.isActive && !!this.controller._state?.launcherExpanded;
  }

  get isAtEnd() {
    return this.column.hasAttribute("sidebar-positionend");
  }

  /* Whether the button of the sidebar is in front of the column or the bookmarks. */
  get hasButton() {
    return this.isWide || (this.isActive && !this.box.hidden && !this.isAtEnd);
  }

  /* ---- Width ----------------------------------------------------------- */

  /* How wide the column would be with its edge at this place. */
  widthAt(x) {
    const { left, right } = this.column.getBoundingClientRect();
    const isRight = this.isAtEnd != this.window.RTL_UI;
    return isRight ? right - x : x - left;
  }

  initEdge() {
    const { edge } = this;
    let offset = null; // from the pointer to the edge, during a drag
    edge.addEventListener("pointerdown", event => {
      if (this.isActive && event.button == 0) {
        offset = this.column.getBoundingClientRect().width - this.widthAt(event.clientX);
        edge.setPointerCapture(event.pointerId);
      }
    });
    // Without this, Firefox would move the edge as well, and stop at the smaller limit.
    edge.addEventListener("mousedown", event => offset !== null && event.stopImmediatePropagation(), true);
    edge.addEventListener("pointermove", event => {
      if (offset === null) {
        return;
      }
      const state = this.controller._state;
      const width = this.widthAt(event.clientX) + offset;
      const isWide = width >= (WIDTH.narrow + WIDTH.min) / 2;
      if (isWide) {
        state.expandedLauncherWidth = Math.round(Math.min(Math.max(width, WIDTH.min), WIDTH.max));
      }
      if (state.launcherExpanded != isWide) {
        state.launcherExpanded = isWide;
      }
    });
    for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) {
      edge.addEventListener(type, () => (offset = null));
    }
  }

  /* The bar gets to know the widths of the wide column and of the bookmarks. */
  update() {
    if (this.sliding) {
      return; // the places are not the final ones
    }
    const { bar, column, box, row, window } = this;
    const widthOf = element => (this.isAtEnd ? 0 : element.getBoundingClientRect().width);
    const wide = this.isWide ? widthOf(column) : 0;
    const side = this.isActive && !box.hidden ? widthOf(box) : 0;
    // The middle of the page, as seen from the end of the window.
    const page = bar.gBrowser.tabbox.getBoundingClientRect();
    const middle = (page.left + page.right) / 2;
    const rest = this.isActive ? (window.RTL_UI ? middle : window.innerWidth - middle) : 0;
    for (const [name, width] of [["--ct-column", wide], ["--ct-side", side], ["--ct-rest", rest]]) {
      width ? bar.toolbox.style.setProperty(name, `${width}px`) : bar.toolbox.style.removeProperty(name);
    }
    for (const element of this.shifted) {
      element.removeAttribute("ct-first");
      element.style.removeProperty("--ct-first");
    }
    this.shifted = [];
    if (!wide && !side) {
      return;
    }
    const shift = (element, place) => {
      const { left, right } = element.getBoundingClientRect();
      const start = window.RTL_UI ? window.innerWidth - right : left;
      const margin = parseFloat(window.getComputedStyle(element).marginInlineStart);
      element.style.setProperty("--ct-first", `${Math.max(margin, place - start + margin)}px`);
      element.setAttribute("ct-first", "");
      this.shifted.push(element);
    };
    // The button of the sidebar is at the end of the bookmarks, and the first one that is not
    // inside of the column or the bookmarks begins after them.
    const isInRow = element => element.getBoundingClientRect().width && window.getComputedStyle(element).position != "absolute";
    const buttons = [...row.children].filter(isInRow);
    const own = buttons.find(({ id }) => id == BUTTON);
    const first = buttons.find(({ id }) => id != BUTTON);
    side && own && shift(own, side - INSIDE);
    first && shift(first, side + wide + AFTER);
  }

  /* ---- Bookmarks ------------------------------------------------------- */

  get canSlide() {
    return this.isActive && !this.isAtEnd && !this.window.gReduceMotion;
  }

  /* The page, the bookmarks, and everything that is visible in the row of the address. */
  locate() {
    const { bar, box, row, document } = this;
    const buttons = [...row.children].filter(({ id }) => id != "urlbar-container");
    const parts = [bar.gBrowser.tabbox, box, ...buttons, document.getElementById("urlbar")];
    return new Map(parts.map(part => [part, part.getBoundingClientRect()]));
  }

  /* What the sidebar shows right now. Firefox empties it before it disappears. */
  paint() {
    const { box, window, document } = this;
    const { left, top, width, height } = box.getBoundingClientRect();
    const ratio = window.devicePixelRatio;
    const picture = document.createElementNS("http://www.w3.org/1999/xhtml", "canvas");
    Object.assign(picture, { width: Math.round(width * ratio), height: Math.round(height * ratio) });
    try {
      const context = picture.getContext("2d");
      context.scale(ratio, ratio);
      context.drawWindow(window, left, top, width, height, "transparent", context.DRAWWINDOW_DRAW_VIEW);
    } catch (error) {
      console.error("Kalahari: picture of the sidebar", error);
    }
    return picture;
  }

  /* Firefox shows and hides its sidebar at once. All parts are already in their final places,
   * and come there from the previous ones. A single clock moves them together with the glass of
   * macOS. The compositor has a clock of its own, which would run ahead of the glass. */
  slide() {
    const { box, column, edge, window, document, bar, places, picture } = this;
    const { toolbox, glass } = bar;
    const browser = document.getElementById("browser");
    this.sliding?.();
    this.places = this.picture = null;
    this.update();
    if (!places || !this.canSlide) {
      return;
    }
    const isOpen = !box.hidden;
    const { tabbox, tabpanels } = bar.gBrowser;
    const page = tabbox.getBoundingClientRect();
    const way = places.get(tabbox).left - page.left; // of the column and the page
    if (Math.abs(way) < 1) {
      return;
    }
    // element -> how far from its place it begins and ends
    const moves = new Map([[column, [way, 0]], [edge, [way, 0]]]);
    for (const [part, { left, width }] of places) {
      const now = part.getBoundingClientRect();
      width && now.width && moves.set(part, [left - now.left, 0]);
    }
    let ghost = null;
    if (isOpen) {
      // The page keeps its previous width until the end, because it would not reach the other
      // edge of the window otherwise. The box around it does not, since the address looks there
      // for the middle of the page.
      const width = `${page.width + Math.abs(way)}px`;
      Object.assign(tabpanels.style, { minWidth: width, maxWidth: width });
      moves.set(box, [way, 0]).set(this.top, [way, 0]);
    } else {
      // The sidebar is empty by now, and its picture leaves in its place.
      const { width } = places.get(box);
      ghost = bar.html("div", "ct-side", browser);
      picture && ghost.append(picture);
      ghost.style.width = this.top.style.width = `${width}px`;
      const away = window.RTL_UI ? width : -width;
      moves.set(ghost, [away + way, away]).set(this.top, [away + way, away]);
    }
    const lines = [toolbox, browser]; // the lines and areas that the stylesheet draws there
    const place = left => {
      for (const [part, [from, to]] of moves) {
        part.style.translate = `${to + (from - to) * left}px`;
      }
      lines.forEach(({ style }) => style.setProperty("--ct-slide", `${(window.RTL_UI ? -way : way) * left}px`));
    };
    const end = () => {
      window.cancelAnimationFrame(frame);
      this.sliding = null;
      ghost?.remove();
      moves.forEach((_, part) => (part.style.translate = ""));
      lines.forEach(({ style }) => style.removeProperty("--ct-slide"));
      Object.assign(tabpanels.style, { minWidth: "", maxWidth: "" });
      this.top.style.width = "";
    };
    let frame = 0;
    let time = 0;
    let last = null;
    const next = now => {
      time += Math.min(STEP, now - (last ?? now));
      last = now;
      const left = SLIDE(time);
      if (left) {
        place(left);
        frame = window.requestAnimationFrame(next);
      } else {
        end();
        this.update();
      }
      glass.move(!!left);
    };
    this.sliding = end;
    place(1);
    frame = window.requestAnimationFrame(next);
    glass.move(true);
  }

  /* ---- Button ---------------------------------------------------------- */

  /* Shows and hides the bookmarks, or whatever the sidebar has shown last. */
  initButton() {
    const { controller } = this;
    this.bar.toolbox.addEventListener(
      "command",
      event => {
        if (this.isActive && event.target.id == BUTTON) {
          event.stopPropagation();
          controller.isOpen
            ? controller.hide({ dismissPanel: false })
            : controller.show(controller.lastOpenedId || controller.DEFAULT_SIDEBAR_ID);
        }
      },
      true
    );
  }

  /* ---- Motion ---------------------------------------------------------- */

  /* Notes where the tabs are before one of them comes or goes. */
  remember(tab, isNew) {
    if (!this.isActive || this.window.gReduceMotion || tab.hidden || this.bar.tabs.hasAttribute("movingtab")) {
      return;
    }
    if (!this.before) {
      const topOf = other => other.querySelector(".tab-stack").getBoundingClientRect().top;
      this.before = new Map(this.bar.gBrowser.visibleTabs.filter(other => other != tab).map(other => [other, topOf(other)]));
      if (isNew) {
        // It has already taken its place.
        const { height } = tab.getBoundingClientRect();
        for (const [other, top] of this.before) {
          isBefore(tab, other) && this.before.set(other, top - height);
        }
      }
      this.window.requestAnimationFrame(() => this.glide());
    }
    isNew || this.vanish(tab);
  }

  glide() {
    const { before } = this;
    this.before = null;
    for (const [tab, top] of before) {
      const stack = tab.isConnected && tab.querySelector(".tab-stack");
      if (!stack) {
        continue;
      }
      stack.getAnimations().forEach(animation => animation.id == "ct-glide" && animation.cancel());
      const way = top - stack.getBoundingClientRect().top;
      if (Math.abs(way) > 0.5) {
        stack.animate([{ translate: `0 ${way}px` }, { translate: "0 0" }], { id: "ct-glide", ...GLIDE });
      }
    }
  }

  /* Firefox removes a closed tab at once. A copy of what it has shown fades away. */
  vanish(tab) {
    const { bar, document } = this;
    const box = tab.querySelector(".tab-background").getBoundingClientRect();
    if (!box.width) {
      return;
    }
    const origin = document.getElementById("browser").getBoundingClientRect();
    const ghost = bar.html("div", "ct-ghost", this.column);
    ghost.toggleAttribute("ct-active", tab.selected);
    const icon = tab.querySelector(".tab-icon-image");
    for (const [element, name] of this.isWide ? [[icon, "img"], [tab.querySelector(".tab-label"), "span"]] : [[icon, "img"]]) {
      const place = element.getBoundingClientRect();
      const part = document.createElementNS(ghost.namespaceURI, name);
      if (name == "img") {
        part.src = tab.getAttribute("image") || "chrome://global/skin/icons/defaultFavicon.svg";
      } else {
        part.textContent = tab.label;
      }
      Object.assign(part.style, { left: `${place.left - box.left}px`, top: `${place.top - box.top}px`, height: `${place.height}px` });
      ghost.append(part);
    }
    const { left, top, width, height } = box;
    Object.assign(ghost.style, { left: `${left - origin.left}px`, top: `${top - origin.top}px`, width: `${width}px`, height: `${height}px` });
    const isLast = bar.gBrowser.visibleTabs.every(other => other == tab || isBefore(other, tab));
    const end = isLast ? { opacity: 0, scale: 0.6 } : { opacity: 0 };
    const animation = ghost.animate([{ opacity: 1, scale: 1 }, end], { duration: isLast ? SHRINK : FADE, fill: "forwards" });
    animation.finished.catch(() => {}).then(() => ghost.remove());
  }
}
