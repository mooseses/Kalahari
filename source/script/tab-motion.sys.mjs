/* Motion of the tabs.
 *
 *   Glide    tabs slide to their new places on a spring.
 *   Drag     the active tab follows the pointer by itself. The drag and drop of the
 *            system starts late and loses the tab as soon as the pointer leaves the
 *            bar, so it is only used for tab groups, split views and several tabs,
 *            or for all of them if the flag is off.
 */

import { clearInterval, setInterval } from "resource://gre/modules/Timer.sys.mjs";
import { GrowingWindow, pointerPosition } from "chrome://kalahari/content/macos.sys.mjs";

const FLAG = "kalahari.drag.safari"; // otherwise, Firefox drags all tabs

const settings = {
  stiffness: 31, // spring measured in Safari, per second
  textStiffness: 45, // the same for the text of a dropped tab
  threshold: 4, // px the pointer moves before a press turns into a drag
  widest: 0.242, // width of the largest tab, as a part of the window
  active: 0.218, // the same for the minimum width of the active tab
  settled: 400, // ms after which a tab that has become active counts as any other
  reach: 100, // px above or below the row, or past its end, until the tab lifts out
  below: 16, // the same below the row of the Separate layout
  grow: 250, // ms in which a new window grows out of the thumbnail
  ring: { after: 300, least: 250, most: 900, time: 180, step: 34 }, // ms, see closeRing()
};

const CHANGES = ["TabSelect", "TabOpen", "TabClose", "TabMove", "TabPinned", "TabUnpinned", "TabShow", "TabHide"];
const POINTER_EVENTS = ["pointermove", "pointerup", "pointercancel", "lostpointercapture", "keydown"];
const BUTTONS = ".tab-close-button, .tab-audio-button, .tab-icon-overlay";

// Size of the window around the thumbnail, width of the thumbnail, and the time it
// takes to become a tab again. The stylesheet has the same numbers.
const WIDTH = 480;
const HEIGHT = 120;
const THUMBNAIL = 111;
const BACK = 280;

/* Resolves when a condition is met, at the latest after some time in ms. */
function until(condition, time) {
  const end = Date.now() + time;
  return new Promise((resolve, reject) => {
    const timer = setInterval(() => {
      try {
        if (!condition() && Date.now() < end) {
          return;
        }
        resolve();
      } catch (error) {
        reject(error);
      }
      clearInterval(timer);
    }, 8);
  });
}

export class TabMotion {
  constructor(bar) {
    this.bar = bar;
    this.window = bar.window;
    this.document = bar.document;
    this.gBrowser = bar.gBrowser;
    this.tabs = bar.tabs;
    this.toolbox = bar.toolbox;
    this.strip = bar.tabs.arrowScrollbox;
    this.urlbar = this.document.getElementById("urlbar");
    this.input = this.urlbar.querySelector(".urlbar-input-container");
    this.reload = this.document.getElementById("stop-reload-button");

    // Each edge of a tab and of the strip is a number for its place in the layout, plus
    // the distance at which it still seems to be: { rest, offset, speed }.
    this.places = new Map(); // tab -> { left, right, since }
    this.span = null; // the strip: { left, right }
    // After a switch, icon and text of both tabs glide to their new places in the same way.
    this.texts = new Map(); // tab -> { offset, speed }, or { from } until the first frame
    this.pointed = -Infinity; // time of the last press on a tab
    this.jumps = false; // whether the next frame shows the new places at once
    this.remember();
    this.watchSelection();
    for (const type of CHANGES) {
      this.tabs.addEventListener(type, () => this.glide());
    }
    this.window.addEventListener("resize", () => this.drag || this.remember());
    this.initDrag();
  }

  /* ---- Glide ----------------------------------------------------------- */

  get canGlide() {
    return (
      this.bar.enabled &&
      !this.bar.isVertical &&
      !(this.pausedUntil > this.window.performance.now()) &&
      !this.window.gReduceMotion &&
      !this.tabs.hasAttribute("movingtab") &&
      !this.strip.hasAttribute("overflowing")
    );
  }

  /* For changes that already move the tabs in another way. */
  pause(time) {
    this.pausedUntil = this.window.performance.now() + time;
    this.window.setTimeout(() => this.drag || this.remember(), time + 10);
  }

  /* Takes the current places as they are, without any motion. */
  remember() {
    this.texts.forEach((text, tab) => this.showText(tab, 0));
    this.texts.clear();
    for (const tab of new Set([...this.places.keys(), ...this.gBrowser.visibleTabs])) {
      this.show(tab, 0);
    }
    this.places.clear();
    this.pillTab = this.gBrowser.selectedTab;
    for (const tab of this.gBrowser.visibleTabs) {
      this.places.set(tab, this.still(this.boxOf(tab)));
    }
    this.span = this.still(this.strip.getBoundingClientRect());
    this.stretch();
  }

  /* Place in the layout, independent of how far the strip is scrolled. */
  boxOf(tab) {
    const { left, right } = tab.getBoundingClientRect();
    const scrolled = tab.pinned ? 0 : this.strip.scrollPosition;
    return { left: left + scrolled, right: right + scrolled };
  }

  still({ left, right }) {
    return { left: { rest: left, offset: 0, speed: 0 }, right: { rest: right, offset: 0, speed: 0 } };
  }

  /* A new tab in the Separate layout fills the space between its neighbors as they are at the
   * moment, and thus grows out of the line between them. */
  sprout(tab, box, front) {
    const place = this.still(box);
    const tabs = this.gBrowser.visibleTabs;
    const next = tabs.slice(tabs.indexOf(tab) + 1).find(other => this.places.has(other) && !other.closing);
    const [start, end] = this.isRTL ? [place.right, place.left] : [place.left, place.right];
    end.offset = next ? this.edgeOf(this.places.get(next), false) - end.rest : 0;
    start.offset = front === null ? 0 : front - start.rest;
    return place;
  }

  /* Where the edge of a place at the end of the line seems to be, or at its start. */
  edgeOf({ left, right }, isEnd) {
    const edge = this.isRTL == isEnd ? left : right;
    return edge.rest + edge.offset;
  }

  /* Moves both edges on: a critically damped spring, with the exact solution for this
   * time step. An edge with another place starts from where it still seems to be. */
  advance(place, box, time, k) {
    let moving = false;
    for (const side of ["left", "right"]) {
      const edge = place[side];
      edge.offset += edge.rest - box[side];
      edge.rest = box[side];
      moving = this.relax(edge, time, k) || moving;
    }
    return moving;
  }

  relax(edge, time, k) {
    const slope = edge.speed + k * edge.offset;
    const decay = Math.exp(-k * time);
    edge.offset = time == Infinity ? 0 : (edge.offset + slope * time) * decay;
    edge.speed = time == Infinity ? 0 : (edge.speed - k * slope * time) * decay;
    if (Math.abs(edge.offset) < 0.1 && Math.abs(edge.speed) < 5) {
      edge.offset = edge.speed = 0;
      return false;
    }
    return true;
  }

  /* Whether a tab is the address field at the moment. */
  isField(tab) {
    return this.bar.isCompact && tab == this.gBrowser.selectedTab;
  }

  /* The icon marks the place of the text. The active tab has another one than the others. */
  iconOf(tab) {
    return this.isField(tab) ? this.bar.icon : tab.querySelector(".tab-icon-image");
  }

  /* Firefox updates the layout before it reports a switch. The places before the switch
   * are only known at the moment in which another tab is being selected. */
  watchSelection() {
    const { tabs } = this;
    let owner = Object.getPrototypeOf(tabs);
    while (owner && !Object.hasOwn(owner, "selectedIndex")) {
      owner = Object.getPrototypeOf(owner);
    }
    const original = owner && Object.getOwnPropertyDescriptor(owner, "selectedIndex");
    if (!original?.set) {
      return;
    }
    Object.defineProperty(tabs, "selectedIndex", {
      configurable: true,
      enumerable: true,
      get: () => original.get.call(tabs),
      set: index => {
        try {
          this.switchTexts(this.gBrowser.selectedTab, tabs.getItemAtIndex(index));
        } catch (error) {
          console.error(error);
        }
        original.set.call(tabs, index);
      },
    });
  }

  switchTexts(previous, tab) {
    if (!tab || tab == previous) {
      return;
    }
    // The old tab carries its icon from the start of the address to the title. In the new
    // tab, the address is in place, and it only follows the edge of the tab.
    const places = [this.iconOf(previous), tab].map(one => {
      return one ? this.window.windowUtils.getBoundsWithoutFlushing(one) : { width: 0 };
    });
    this.texts.forEach((text, other) => this.showText(other, 0));
    this.texts.clear();
    // With the keyboard, Safari switches without any motion. A tab that is new, or the
    // successor of a closed one, still glides.
    const isPointed = this.window.performance.now() - this.pointed < settings.settled;
    const isNew = !this.places.has(tab) || previous.closing;
    this.jumps = !isPointed && !isNew;
    // In such a tab, the ring closes in from outside. Otherwise, it is there at once.
    if (isNew) {
      this.awaitRing();
    } else {
      this.endRing();
    }
    if (this.canGlide && !this.drag && !this.jumps && this.bar.isCompact) {
      [previous, tab].forEach((one, index) => {
        if (places[index].width && this.places.has(one) && !one.closing) {
          this.texts.set(one, { from: places[index].x });
        }
      });
    }
  }

  showText(tab, shift) {
    const value = Math.abs(shift) > 0.05 ? `${shift.toFixed(2)}px` : "";
    if (this.isField(tab)) {
      this.urlbar.style.setProperty("--ct-text-shift", value || "0px");
    } else {
      tab.querySelector(".tab-content").style.translate = value;
    }
  }

  /* One frame for the texts, after the tabs have got their places in this frame. */
  moveTexts(time, seen) {
    let moving = false;
    for (const [tab, text] of this.texts) {
      if (!seen.has(tab)) {
        this.texts.delete(tab);
        continue;
      }
      if ("from" in text) {
        this.showText(tab, 0);
        const isNew = tab == this.gBrowser.selectedTab;
        const { x, width } = (isNew ? tab : this.iconOf(tab)).getBoundingClientRect();
        text.offset = width ? text.from - x : 0;
        text.speed = 0;
        delete text.from;
      } else {
        this.relax(text, time, settings.stiffness);
      }
      this.showText(tab, text.offset);
      if (text.offset) {
        moving = true;
      } else {
        this.texts.delete(tab);
      }
    }
    return moving;
  }

  /* Shows the strip as wide as it still seems to be. */
  stretch() {
    const { left, right } = this.span;
    const isStill = !left.offset && !right.offset;
    this.strip.toggleAttribute("ct-stretching", !isStill);
    for (const [name, value] of Object.entries({
      "--ct-out-left": -left.offset,
      "--ct-out-right": right.offset,
      "--ct-in-left": left.offset,
      "--ct-in-right": -right.offset,
    })) {
      if (isStill) {
        this.strip.style.removeProperty(name);
      } else {
        this.strip.style.setProperty(name, `${Math.max(0, value).toFixed(2)}px`);
      }
    }
    this.cutAddress(isStill);
  }

  /* The address of a new tab lies above the strip and not inside of it. The part beyond the
   * visible end of the strip therefore has to be hidden separately. */
  cutAddress(isStill) {
    const { style } = this.input;
    if (isStill || !this.bar.isCompact) {
      style.clipPath = "";
      return;
    }
    const strip = this.strip.getBoundingClientRect();
    const { left, right } = this.input.getBoundingClientRect();
    const before = Math.max(0, strip.left + this.span.left.offset - left);
    const after = Math.max(0, right - strip.right - this.span.right.offset);
    style.clipPath = before || after ? `inset(-8px ${after.toFixed(2)}px -8px ${before.toFixed(2)}px)` : "";
  }

  /* Shows a tab next to its place, and wider or narrower by "growth". "whole" moves the
   * active tab together with the address, otherwise only the text inside it slides. */
  show(tab, shift, pill, whole, growth = 0) {
    const { style } = tab.querySelector(".tab-stack");
    const value = Math.abs(shift) > 0.05 ? `${shift.toFixed(2)}px` : "";
    style.clipPath = "";
    const width = Math.abs(growth) > 0.05 && !this.isField(tab) ? `max(0px, 100% + ${growth.toFixed(2)}px)` : "";
    style.width = style.minWidth = style.maxWidth = width;
    if (this.isField(tab)) {
      style.translate = whole ? value : "";
      this.moveAddress((whole && value) || "0px", (!whole && value) || "0px");
      return;
    }
    style.translate = value;
    if (value && pill) {
      // The active tab is translucent, so nothing may slide below it.
      const box = tab.getBoundingClientRect();
      const isBefore = box.left < pill.left;
      const left = box.left + shift - (this.isRTL ? growth : 0);
      const hidden = isBefore ? left + box.width + growth - pill.left : pill.right - left;
      if (hidden > 0) {
        style.clipPath = isBefore ? `inset(-4px ${hidden}px -4px -4px)` : `inset(-4px -4px -4px ${hidden}px)`;
      }
    }
  }

  /* How far a tab is from its place. The active tab always has its final width, and does
   * not move at all if one of its edges stays where it is. */
  shiftOf({ left, right }, isActive) {
    if (!isActive) {
      return this.isRTL ? right.offset : left.offset;
    }
    const isSame = left.offset * right.offset > 0;
    return isSame ? Math.sign(left.offset) * Math.min(Math.abs(left.offset), Math.abs(right.offset)) : 0;
  }

  get isRTL() {
    return this.direction < 0;
  }

  /* Width of a tab that is dragged into the strip, together with some others. */
  widthAmong(count) {
    const { width } = this.strip.getBoundingClientRect();
    const window = this.window.innerWidth;
    if (!this.bar.isCompact) {
      return width / (count + 1);
    }
    return Math.min(settings.widest * window, Math.max(this.activeWidth, width / (count + 1)));
  }

  get activeWidth() {
    if (!this.bar.isCompact) {
      return this.strip.getBoundingClientRect().height;
    }
    const { width } = this.strip.getBoundingClientRect();
    return Math.max(160, Math.min(settings.active * this.window.innerWidth, 0.334 * width));
  }

  moveAddress(shift, textShift) {
    this.urlbar.style.setProperty("--ct-pill-shift", shift);
    this.urlbar.style.setProperty("--ct-text-shift", textShift);
    this.reload?.style.setProperty("--ct-pill-shift", shift);
  }

  glide(duration = 600) {
    this.glideUntil = this.window.performance.now() + duration;
    if (!this.gliding) {
      this.gliding = true;
      this.tabs.setAttribute("ct-gliding", "");
      this.last = this.window.performance.now();
      this.window.requestAnimationFrame(now => this.step(now));
    }
    if (!this.isHolding) {
      this.isHolding = true;
      this.window.queueMicrotask(() => this.hold());
    }
  }

  /* macOS can ask for a picture of the window before the next frame. As soon as Firefox has
   * finished a change, the tabs are therefore shown where they were before. */
  hold() {
    this.isHolding = false;
    if (this.gliding && !this.drag && this.canGlide) {
      this.arrange(this.window.performance.now(), this.jumps ? Infinity : 0, true);
    }
  }

  step(now) {
    const { drag } = this;
    const time = this.jumps && !drag ? Infinity : Math.min(0.05, Math.max(0.001, (now - this.last) / 1000));
    this.jumps = false;
    this.last = now;
    const animate = this.canGlide || (drag && !this.window.gReduceMotion);
    if (!animate && !drag) {
      this.gliding = false;
      this.tabs.removeAttribute("ct-gliding");
      this.remember();
      return;
    }
    const moving = this.arrange(now, time, animate);
    const isWaiting = this.closeRing(now);
    if (moving || isWaiting || now < this.glideUntil) {
      this.window.requestAnimationFrame(next => this.step(next));
    } else {
      this.gliding = false;
      this.tabs.removeAttribute("ct-gliding");
    }
  }

  /* One frame: moves everything on by some time, and returns whether there is more to come. */
  arrange(now, time, animate) {
    const { drag } = this;
    // Buttons in front of the strip can have come or gone together with the tab.
    this.bar.countTabs();
    this.bar.findSlot();
    if (drag) {
      this.follow(drag, time);
    }

    const { selectedTab } = this.gBrowser;
    const changes = [];
    const seen = new Set();
    let moving = !!drag;
    let front = null; // the end of the tab in front, before this frame
    for (const tab of this.gBrowser.visibleTabs) {
      if (tab.closing || tab == drag?.tab) {
        continue;
      }
      seen.add(tab);
      const box = this.boxOf(tab);
      const room = drag?.room.get(tab) || 0; // space for the dragged tab
      const isActive = this.isField(tab);
      box.left += room;
      box.right += room;
      const isReady = tab.hasAttribute("fadein") || isActive;
      if (!this.bar.isCompact && animate && !this.places.has(tab)) {
        if (!isReady) {
          this.show(tab, 0, null, false, -box.right); // not visible yet
          continue;
        }
        this.places.set(tab, this.sprout(tab, box, front));
      }
      const place = this.places.get(tab);
      front = this.edgeOf(place || this.still(box), true);
      if (!place || !isReady) {
        this.places.set(tab, this.still(box));
        continue;
      }
      // A tab that has become active is in its place at once, as well as after further
      // changes shortly after, for example because the previous one closes.
      if (isActive && tab != this.pillTab) {
        place.since = now;
      }
      const whole = isActive && !(now - place.since < settings.settled);
      const k = isActive && !whole ? settings.textStiffness : settings.stiffness;
      moving = this.advance(place, box, animate ? time : Infinity, k) || moving;
      changes.push([tab, place, room, whole]);
    }
    for (const tab of this.places.keys()) {
      if (!seen.has(tab) && tab != drag?.tab) {
        this.places.delete(tab);
      }
    }
    this.pillTab = selectedTab;

    // While a tab is dragged, it is opaque and covers the others by itself.
    let pill = null;
    if (!drag && this.bar.isCompact) {
      const { left, right } = selectedTab.getBoundingClientRect();
      const active = changes.find(([tab]) => tab == selectedTab);
      const move = active?.[3] ? this.shiftOf(active[1], true) : 0;
      pill = { left: left + move, right: right + move };
    }
    for (const [tab, place, room, whole] of changes) {
      const isActive = this.isField(tab);
      this.show(tab, room + this.shiftOf(place, isActive), pill, whole, isActive ? 0 : place.right.offset - place.left.offset);
    }
    moving = this.moveTexts(animate ? time : Infinity, seen) || moving;
    moving = this.advance(this.span, this.strip.getBoundingClientRect(), animate && !drag ? time : Infinity, settings.stiffness) || moving;
    this.stretch();

    const edges = [...changes.flatMap(([, { left, right }]) => [left, right]), this.span.left, this.span.right];
    this.isCalm = edges.every(({ offset }) => Math.abs(offset) < 1);
    return moving;
  }

  /* ---- Ring ------------------------------------------------------------- */

  /* In a new tab, the ring around the address closes in from outside as soon as the tabs have
   * come to rest. */
  awaitRing() {
    const { window, tabs } = this;
    tabs.setAttribute("ct-fresh", "waiting");
    this.freshSince = window.performance.now();
    window.clearTimeout(this.fresh);
    // Tabs that do not glide have no frames either.
    this.fresh = window.setTimeout(() => this.gliding || this.closeRing(Infinity), settings.ring.after);
  }

  /* Without a ring, or as soon as it is in its place. */
  endRing() {
    this.window.clearTimeout(this.fresh);
    this.tabs.removeAttribute("ct-fresh");
    this.tabs.style.removeProperty("--ct-ring");
  }

  /* Returns whether the ring still has to wait. */
  closeRing(now) {
    const { window, tabs } = this;
    if (tabs.getAttribute("ct-fresh") != "waiting") {
      return false;
    }
    const { least, most } = settings.ring;
    const waited = now - this.freshSince;
    const isFocused = this.urlbar.hasAttribute("focused");
    if (waited < least || (waited < most && !(this.isCalm && isFocused))) {
      return true;
    }
    if (!isFocused || window.gReduceMotion) {
      this.endRing();
      return false;
    }
    tabs.setAttribute("ct-fresh", "closing");
    this.moveRing(0, window.performance.now());
    return false;
  }

  /* Firefox is often busy while a tab opens. A frame that comes late only moves the ring by
   * the usual step, so that the motion remains visible. */
  moveRing(progress, last) {
    if (this.tabs.getAttribute("ct-fresh") != "closing") {
      return;
    }
    if (progress >= 1) {
      this.endRing();
      return;
    }
    this.tabs.style.setProperty("--ct-ring", (1 - (1 - progress) ** 3).toFixed(3));
    this.window.requestAnimationFrame(now => {
      const { time, step } = settings.ring;
      this.moveRing(progress + Math.min(step, Math.max(1, now - last)) / time, now);
    });
  }

  /* ---- Drag ------------------------------------------------------------ */

  /* A dragged tab is always in one of three zones:
   *   strip    it follows the pointer sideways, however high or low the pointer is
   *   pinned   the same, in front of the strip. Dropping it there pins it.
   *   lifted   far away from the bar, it is a small picture of its page
   * Firefox learns about the new place only when the tab is dropped. */
  initDrag() {
    const { tabs } = this;
    this.pill = this.bar.html("div", "ct-pill", this.toolbox);
    this.thumbnail = new Thumbnail(this);
    this.listener = event => this[event.type](event);

    tabs.addEventListener("pointerdown", event => this.press(event), true);
    // Firefox takes a dragged tab for one that the pointer has just reached, and
    // would show its preview card again.
    tabs.addEventListener("TabHoverStart", event => this.pressed && event.stopPropagation(), true);
    // Our own drag replaces the one of the system.
    tabs.addEventListener(
      "dragstart",
      event => {
        if (this.pressed) {
          event.preventDefault();
          event.stopPropagation();
        }
      },
      true
    );
    // The click at the end of a drag is not meant as a click.
    tabs.addEventListener(
      "click",
      event => {
        if (this.dragged) {
          event.preventDefault();
          event.stopPropagation();
        }
      },
      true
    );
    tabs.addEventListener("TabClose", event => {
      if (event.target == this.drag?.tab) {
        this.pointercancel();
      } else if (event.target == this.leaving?.tab) {
        this.finish(this.leaving);
      }
    });
  }

  canDrag(tab, event) {
    return (
      Services.prefs.getBoolPref(FLAG, true) &&
      this.bar.enabled &&
      !this.bar.isVertical &&
      event.isPrimary &&
      event.button == 0 &&
      event.pointerType == "mouse" &&
      !(event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) &&
      !event.target.closest(BUTTONS) &&
      !tab.multiselected &&
      !tab.closing &&
      !this.tabs.querySelector("tab-group:not([ct-flat]), tab-split-view-wrapper")
    );
  }

  press(event) {
    this.dragged = false;
    const tab = event.target.closest?.(".tabbrowser-tab");
    if (tab) {
      this.pointed = this.window.performance.now();
    }
    if (this.pressed || this.leaving || !tab || !this.canDrag(tab, event)) {
      return;
    }
    this.tabs.previewPanel?.deactivate(null, { force: true });
    // From now on, all events of the pointer come here, wherever it goes.
    tab.setPointerCapture(event.pointerId);
    this.pressed = { tab, start: event, pointer: event };
    for (const type of POINTER_EVENTS) {
      this.window.addEventListener(type, this.listener, true);
    }
  }

  release() {
    this.pressed = null;
    for (const type of POINTER_EVENTS) {
      this.window.removeEventListener(type, this.listener, true);
    }
  }

  pointermove(event) {
    const { start } = this.pressed;
    this.pressed.pointer = event;
    const distance = Math.max(Math.abs(event.clientX - start.clientX), Math.abs(event.clientY - start.clientY));
    if (!this.drag && distance >= settings.threshold) {
      this.start(this.pressed);
    }
  }

  pointerup(event) {
    const { drag, pressed } = this;
    this.release();
    if (drag) {
      pressed.pointer = event;
      this.dragged = true;
      this.drop();
    }
  }

  pointercancel() {
    this.release();
    if (this.drag) {
      this.finish(this.drag);
      this.glide();
    }
  }

  lostpointercapture() {
    // Normally comes after "pointerup", when nothing is left to do.
    this.pointercancel();
  }

  keydown(event) {
    if (event.key == "Escape" && this.drag) {
      event.preventDefault();
      event.stopPropagation();
      this.dragged = true;
      this.pointercancel();
    }
  }

  start(pressed) {
    const { tab } = pressed;
    const { window, gBrowser } = this;
    if (!tab.selected) {
      gBrowser.selectedTab = tab;
    }
    window.gURLBar.view.close();
    this.label(tab);
    const home = tab.pinned ? "pinned" : "strip";
    this.drag = { tab, pressed, home, room: new Map(), window: [window.screenX, window.screenY] };
    // A window with a single tab moves as a whole.
    this.setZone(this.drag, gBrowser.visibleTabs.length > 1 ? home : "window");
    this.glide();
  }

  /* In the Separate layout, the copy of the dragged tab shows what the tab shows. */
  label(tab) {
    this.pill.replaceChildren();
    if (!this.bar.isCompact) {
      const text = this.bar.html("div", "ct-pill-text", this.pill);
      const image = tab.getAttribute("image");
      // Without an icon of its own, only a pinned tab shows one.
      if (image || tab.pinned) {
        const icon = this.document.createElementNS(text.namespaceURI, "img");
        icon.src = image || "chrome://global/skin/icons/defaultFavicon.svg";
        text.append(icon);
      }
      if (!tab.pinned) {
        const title = this.document.createElementNS(text.namespaceURI, "span");
        title.textContent = tab.label;
        text.append(title);
      }
    }
  }

  setZone(drag, zone, pointer) {
    const { tab, home } = drag;
    const { thumbnail } = this;
    if (zone == "lifted") {
      drag.grab = 0.5;
      thumbnail.open(tab, pointer, this.pill.getBoundingClientRect().width);
    } else if (drag.zone == "lifted") {
      thumbnail.turnBack();
    }
    // Coming from the strip, the tab is the last one in front of it, and vice versa.
    drag.to = drag.zone == "lifted" ? null : zone == "pinned" ? Infinity : 0;
    if (!drag.zone) {
      drag.to = undefined;
    }
    drag.zone = zone;
    this.toolbox.setAttribute("ct-dragging", zone);
    // Away from home, its own place closes, and the script reserves another one.
    tab.toggleAttribute("ct-away", zone != home && zone != "window");
  }

  chooseZone(drag, pointer, strip) {
    const { zone } = drag;
    const { clientX, clientY } = pointer;
    const [start, end] = this.flow(strip);
    const x = this.direction * clientX;
    const offset = clientY - (strip.top + strip.bottom) / 2;
    const height = Math.abs(offset);
    const reach = !this.bar.isCompact && offset > 0 ? settings.below : settings.reach;
    if (zone == "lifted" ? height > strip.height / 2 || x > end : height > reach || x > end + settings.reach) {
      return this.canLift ? "lifted" : zone;
    }
    return x < start + 4 ? "pinned" : "strip";
  }

  get canLift() {
    return Services.prefs.getBoolPref("browser.tabs.allowTabDetach", true);
  }

  get direction() {
    return this.window.RTL_UI ? -1 : 1;
  }

  /* Start and end of a rectangle in reading direction. */
  flow({ left, right }) {
    return this.direction > 0 ? [left, right] : [-right, -left];
  }

  /* The last event of the pointer, moved to where the pointer is by now. */
  latest(event) {
    const now = pointerPosition(this.window);
    const dx = now?.x - event.screenX;
    const dy = now?.y - event.screenY;
    // A larger distance has another reason, for example a simulated pointer.
    if (!(Math.hypot(dx, dy) < 150)) {
      return event;
    }
    return { clientX: event.clientX + dx, clientY: event.clientY + dy, screenX: now.x, screenY: now.y };
  }

  /* Runs once per frame: the dragged tab follows the pointer, the others make room. */
  follow(drag, time, pointer = this.latest(drag.pressed.pointer)) {
    const { tab, pressed, room, home } = drag;
    const { start } = pressed;
    if (drag.zone == "window") {
      const [x, y] = drag.window;
      this.window.moveTo(x + pointer.screenX - start.screenX, y + pointer.screenY - start.screenY);
      return;
    }
    const zone = this.chooseZone(drag, pointer, this.strip.getBoundingClientRect());
    if (zone != drag.zone) {
      this.setZone(drag, zone, pointer);
    }
    room.clear();
    this.thumbnail.move(pointer);
    if (zone == "lifted") {
      this.places.delete(tab);
      return;
    }

    // The place for the tab: its own one, or one that the script reserves.
    const all = this.gBrowser.visibleTabs.filter(other => !other.closing && other.pinned == (zone == "pinned"));
    const others = all.filter(other => other != tab);
    let size;
    if (zone == home) {
      size = tab.getBoundingClientRect().width;
    } else {
      size = zone == "pinned" ? this.activeWidth + 2 : this.widthAmong(others.length);
      this.toolbox.style.setProperty("--ct-guest", `${size}px`);
    }
    drag.grab ??= (start.clientX - tab.getBoundingClientRect().left) / size;
    drag.width ??= size;
    drag.width += (size - drag.width) * (Math.abs(size - drag.width) < 0.5 ? 1 : 1 - Math.exp(-settings.stiffness * time));

    const { width } = drag;
    const strip = this.strip.getBoundingClientRect();
    let left = pointer.clientX - drag.grab * width;
    if (zone == "strip" && this.strip.hasAttribute("overflowing")) {
      left = Math.max(strip.left, Math.min(strip.right - width, left));
      this.scrollAtEdges(left, width, strip, time);
    }

    // Where the others are while the dragged tab is behind them all.
    const from = zone == home ? all.indexOf(tab) : zone == "pinned" ? Infinity : 0;
    const items = others.map((other, index) => {
      const [begin, end] = this.flow(other.getBoundingClientRect());
      return { begin, base: index < from ? begin : begin - size, size: end - begin };
    });
    const [pillStart, pillEnd] = this.flow({ left, right: left + width });
    drag.to = Math.min(drag.to === undefined ? from : drag.to ?? this.nearest(items, pillStart), items.length);
    // A neighbor moves when the front of the dragged tab reaches its far end, or its middle in
    // the Separate layout.
    const part = this.bar.isCompact ? 1 : 0.5;
    while (drag.to < items.length && pillEnd >= items[drag.to].base + size + items[drag.to].size * part) {
      drag.to++;
    }
    while (drag.to > 0 && pillStart < items[drag.to - 1].base + items[drag.to - 1].size * (1 - part) + 0.01) {
      drag.to--;
    }
    items.forEach(({ begin, base }, index) => {
      room.set(others[index], this.direction * ((index < drag.to ? base : base + size) - begin));
    });
    drag.others = others;

    const scrolled = zone == "strip" ? this.strip.scrollPosition : 0;
    this.places.set(tab, this.still({ left: left + scrolled, right: left + width + scrolled }));
    this.pill.style.width = `${width}px`;
    this.pill.style.translate = `${left.toFixed(2)}px`;
    this.toolbox.style.setProperty("--ct-drag-width", `${width}px`);
    this.moveAddress(`${left.toFixed(2)}px`, "0px");
  }

  nearest(items, start) {
    const places = [...items.map(item => item.base), items.length ? items.at(-1).base + items.at(-1).size : 0];
    const distances = places.map(place => Math.abs(place - start));
    return distances.indexOf(Math.min(...distances));
  }

  scrollAtEdges(left, width, strip, time) {
    const zone = 24;
    const before = strip.left + zone - left;
    const after = left + width - (strip.right - zone);
    const depth = before > 0 ? -before : after > 0 ? after : 0;
    if (depth) {
      this.strip.scrollByPixels(depth * 25 * time, true);
    }
  }

  drop() {
    const { drag, gBrowser } = this;
    this.follow(drag, 0.001, drag.pressed.pointer);
    const { tab, zone, home, to, others, pressed } = drag;
    if (zone == "lifted") {
      this.dropOutside(drag, pressed.pointer);
      return;
    }
    this.finish(drag);
    if (zone != "window") {
      // The tab snaps into its place, and its text follows.
      this.pillTab = null;
      if (zone != home) {
        zone == "pinned" ? gBrowser.pinTab(tab) : gBrowser.unpinTab(tab);
      }
      if (to < others.length) {
        gBrowser.moveTabBefore(tab, others[to]);
      } else if (others.length) {
        gBrowser.moveTabAfter(tab, others.at(-1));
      }
    }
    this.glide();
  }

  dropOutside(drag, pointer) {
    const { window } = this;
    const { tab } = drag;
    // Until the tab has moved, this window looks as if it had left already.
    this.drag = null;
    this.leaving = drag;
    window.setTimeout(() => this.finish(drag), 3000);

    const target = this.windowAt(pointer);
    if (target) {
      this.thumbnail.close();
      const next = target.gBrowser.visibleTabs.find(other => {
        const { left, width } = other.getBoundingClientRect();
        return !other.pinned && this.direction * (target.mozInnerScreenX + left + width / 2 - pointer.screenX) > 0;
      });
      target.gBrowser.adoptTab(tab, { tabIndex: next ? next.index : target.gBrowser.tabs.length, selectTab: true });
      target.focus();
      return;
    }
    // Firefox opens the window. The pointer ends up in the middle of its upper part.
    // Next to the bar, Firefox would refuse, so it hears of a place further down.
    const { bottom, height } = this.strip.getBoundingClientRect();
    const isAbove = pointer.screenY < window.screenY;
    const screenY = isAbove ? pointer.screenY : Math.max(pointer.screenY, window.mozInnerScreenY + bottom + height);
    tab._dragData = {
      offsetX: window.outerWidth / 2,
      offsetY: window.outerHeight / 4 + screenY - pointer.screenY,
      movingTabs: [tab],
      movingTabsSet: new Set([tab]),
    };
    const screens = Cc["@mozilla.org/gfx/screenmanager;1"].getService(Ci.nsIScreenManager);
    let isOpen = false;
    const observer = (opened, topic) => {
      if (topic == "domwindowopened") {
        isOpen = true;
        this.thumbnail.turnInto(opened, pointer);
      }
    };
    Services.ww.registerNotification(observer);
    try {
      this.tabs.tabDragAndDrop.handle_dragend({
        dataTransfer: { mozGetDataAt: () => tab, dropEffect: "none", mozUserCancelled: false },
        screenX: pointer.screenX,
        screenY,
        screen: screens.screenForRect(pointer.screenX, pointer.screenY, 1, 1),
        stopPropagation() {},
      });
    } finally {
      Services.ww.unregisterNotification(observer);
      if (!isOpen) {
        this.finish(drag);
        this.glide();
      }
    }
  }

  /* Another window whose bar is below the pointer. */
  windowAt({ screenX, screenY }) {
    const isInside = (window, { left, right, top, bottom }) => {
      const x = screenX - window.mozInnerScreenX;
      const y = screenY - window.mozInnerScreenY;
      return x >= left && x <= right && y >= top && y <= bottom;
    };
    const { window } = this;
    if (isInside(window, { left: 0, right: window.innerWidth, top: 0, bottom: window.innerHeight })) {
      return null;
    }
    const isPrivate = other => other.document.documentElement.hasAttribute("privatebrowsingmode");
    return window.BrowserWindowTracker.orderedWindows.find(
      other =>
        other != window &&
        !other.closed &&
        other.windowState != other.STATE_MINIMIZED &&
        isPrivate(other) == isPrivate(window) &&
        isInside(other, other.gNavToolbox.getBoundingClientRect())
    );
  }

  finish(drag) {
    if (drag != this.drag && drag != this.leaving) {
      return;
    }
    this.drag = this.leaving = null;
    drag.tab.style.MozUserFocus = "";
    drag.tab.removeAttribute("ct-away");
    this.thumbnail.close();
    this.toolbox.removeAttribute("ct-dragging");
    this.toolbox.style.removeProperty("--ct-guest");
    this.moveAddress("0px", "0px");
  }
}

/* The small picture of the page that a tab turns into far away from the bar. It is a
 * window of its own, so that it can leave the browser window. */
class Thumbnail {
  constructor(motion) {
    this.motion = motion;
    this.window = motion.window;
    const { document } = motion;
    this.panel = document.createXULElement("panel");
    this.panel.id = "ct-thumbnail";
    for (const [name, value] of Object.entries({
      type: "drag",
      noautohide: "true",
      noautofocus: "true",
      level: "top",
      flip: "none", // may stick out of the screen
    })) {
      this.panel.setAttribute(name, value);
    }
    this.box = motion.bar.html("div", "ct-thumbnail-box", this.panel);
    this.canvas = motion.bar.html("canvas", "ct-thumbnail-page", this.box);
    document.getElementById("mainPopupSet").append(this.panel);
  }

  open(tab, pointer, width) {
    const { box, panel } = this;
    const { width: pageWidth, height: pageHeight } = tab.linkedBrowser.getBoundingClientRect();
    box.querySelector("#ct-address")?.remove();
    const address = this.motion.document.getElementById("ct-address")?.cloneNode(true);
    if (address) {
      // Pages without a domain show their address in the field of Firefox.
      const text = address.querySelector("#ct-domain");
      text.textContent ||= this.window.gURLBar.value || tab.label;
      box.prepend(address);
    }
    box.removeAttribute("ct-page");
    box.style.setProperty("--ct-width", `${width}px`);
    box.style.setProperty("--ct-ratio", pageHeight / pageWidth);
    const { color, scheme } = this.motion.bar.glass?.pill || {};
    box.style.backgroundColor = color || "ButtonFace";
    box.style.color = scheme == "dark" ? "#f0f0f0" : "#262626";
    this.isOpen = true;
    this.isWaiting = false; // for the window of an earlier drag
    this.back = 0;
    this.capture(tab, pageWidth);
    panel.openPopupAtScreen(pointer.screenX - WIDTH / 2, pointer.screenY - HEIGHT / 2, false);
    box.getBoundingClientRect();
    box.setAttribute("ct-page", "");
  }

  async capture(tab, width) {
    const { canvas, window } = this;
    try {
      const scale = (THUMBNAIL * window.devicePixelRatio) / width;
      const picture = await tab.linkedBrowser.browsingContext.currentWindowGlobal.drawSnapshot(null, scale, "white");
      canvas.width = picture.width;
      canvas.height = picture.height;
      canvas.getContext("2d").drawImage(picture, 0, 0);
      picture.close();
    } catch {
      // The thumbnail stays white.
    }
  }

  /* On its way back into the bar, it moves into the row while it becomes a tab. */
  move({ screenX, screenY }) {
    if (!this.isOpen) {
      return;
    }
    let y = screenY;
    if (this.back) {
      const share = Math.min(1, (this.window.performance.now() - this.back) / BACK);
      const { top, height } = this.motion.strip.getBoundingClientRect();
      y += (this.window.mozInnerScreenY + top + height / 2 - screenY) * share;
      if (share == 1) {
        this.close();
        return;
      }
    }
    this.panel.moveTo(screenX - WIDTH / 2, y - HEIGHT / 2);
  }

  turnBack() {
    this.back = this.window.performance.now();
    this.box.removeAttribute("ct-page");
    this.motion.toolbox.setAttribute("ct-landing", "");
  }

  /* Firefox moves the tab only after its new window has been visible for a moment,
   * empty. The window therefore stays hidden until the page is there, and then grows
   * out of the thumbnail, where macOS can do this. */
  async turnInto(window, { screenX, screenY }) {
    this.isWaiting = true;
    const growing = GrowingWindow.create(window);
    try {
      await this.arrival(window);
      if (growing && !window.gReduceMotion) {
        growing.start({ x: screenX, y: screenY, width: THUMBNAIL });
        await this.grow(growing, window);
      }
    } catch (error) {
      console.error("Kalahari: new window", error);
    } finally {
      growing?.finish();
      this.stopWaiting();
    }
  }

  /* Resolves as soon as the new window shows the page, with the right colors. */
  async arrival(window) {
    const themeOf = ({ document }) => document.documentElement.style.getPropertyValue("--lwt-accent-color");
    const theme = themeOf(this.window);
    const start = Date.now();
    await until(() => window.gBrowserInit?.delayedStartupFinished, 1500);
    const glass = window.Kalahari?.glass;
    for (let i = 0; i < 3 && glass; i++) {
      const { reports } = glass;
      glass.ask();
      await until(() => glass.reports > reports, 300);
    }
    // Themes of extensions need a little longer.
    await until(() => !glass?.fading && themeOf(window) == theme, start + 600 - Date.now());
  }

  /* The window takes the place of the thumbnail and grows from there. */
  grow(growing, window) {
    return new Promise((resolve, reject) => {
      let start = 0;
      const step = now => {
        try {
          if (!start) {
            start = now;
            this.stopWaiting();
          }
          const share = Math.min(1, (now - start) / settings.grow);
          growing.show(share);
          share < 1 ? window.requestAnimationFrame(step) : resolve();
        } catch (error) {
          reject(error);
        }
      };
      window.requestAnimationFrame(step);
    });
  }

  stopWaiting() {
    if (this.isWaiting) {
      this.isWaiting = false;
      this.close();
    }
  }

  close() {
    if (this.isOpen && !this.isWaiting) {
      this.isOpen = false;
      this.panel.hidePopup();
    }
    this.motion.toolbox.removeAttribute("ct-landing");
  }
}
