/* Swiping to the previous or next page, as in Safari.
 *
 * The page follows the fingers. On the way back it moves to the right, and the previous page
 * appears below. On the way forward, the next page arrives from the right and covers the
 * current one. Shade and shadow have the numbers of WebKit (ViewGestureControllerMac.mm).
 *
 * The other page is a picture that was taken when the user left it. It stays until the
 * real page is ready again. Firefox still recognizes the gesture and decides about it,
 * only its arrow is replaced.
 *
 * On macOS, layers of the system move the pages (PageSlide in page-layers.sys.mjs).
 * Everywhere else, the elements of Firefox itself do so (Stage). */

import { PageSlide } from "chrome://kalahari/content/page-layers.sys.mjs";

const MESSAGE = "kalahari:swipe";
const FLAG = "kalahari.swipe.safari";

const settings = {
  shade: 0.12, // of the lower page
  shadow: 0.06, // at the edge of the upper page
  shadowWidth: 81, // px
  stiffness: 25, // of the spring that finishes the motion, per second
  height: 0.5, // part of its former height at which a page counts as complete
  pause: 100, // ms without a movement, after which the fingers rest
  patience: 3000, // ms until the picture disappears in any case
  fresh: 1000, // ms in which a page needs no second picture
  quality: 0.85, // of the stored pictures
  memory: 96 << 20, // bytes for the compressed pictures of all tabs of a window
  layers: 256 << 20, // bytes for the latest pages, which are kept in the memory of the graphics card
  rate: 120, // positions per second for the end of the motion
};

/* As soon as the fingers move back a little, Firefox reports a quarter of the way instead of the
 * real position, because the page would stay if they left the touchpad now (SwipeTracker.cpp).
 * Its arrow needs this, whereas a page has to stay below the fingers. With these values, the
 * position is always exact, and PageSwipe itself decides at the end. */
const TRACKER = "widget.swipe.";
const TOLERANCE = "velocity-twitch-tolerance";
const SPEED = "success-velocity-contribution"; // lets a short, but quick swipe count
const QUARTER = 0.999 * 0.25;

// The shadow of WebKit, from the edge of the upper page to the left: [place, opacity]
const STOPS = [
  [0, 1],
  [0.03125, 0.99],
  [0.0625, 0.98],
  [0.0938, 0.95],
  [0.125, 0.92],
  [0.1875, 0.82],
  [0.25, 0.71],
  [0.375, 0.46],
  [0.4375, 0.35],
  [0.5, 0.25],
  [0.5625, 0.17],
  [0.625, 0.11],
  [0.6875, 0.07],
  [0.75, 0.04],
  [0.875, 0.01],
  [1, 0],
];

/* ---- Inside the page ---------------------------------------------------- */

/* Runs in every tab. It reports that the user is about to follow a link, and that a
 * page is ready. */
function script(message, settings) {
  const place = () => {
    const root = content.document.documentElement;
    return { height: root?.scrollHeight || 0, top: content.scrollY };
  };
  const report = (name, data) => sendAsyncMessage(`${message}:${name}`, data);

  const LINKS = "a, button, summary, [role], [onclick], input[type=submit], input[type=image]";
  addEventListener(
    "mousedown",
    ({ button, composedTarget: target }) => {
      if (button == 0 && target?.nodeType == 1) {
        if (target.closest(LINKS) || content.getComputedStyle(target).cursor == "pointer") {
          report("leaving", place());
        }
      }
    },
    { capture: true, mozSystemGroup: true }
  );

  const isTop = event => event.target == content.document;
  addEventListener("DOMContentLoaded", event => isTop(event) && report("here"), true);
  addEventListener("pageshow", event => isTop(event) && report("here"), true);

  // Is the page as high and as far scrolled as it was? Then it is ready after two frames.
  let waiting = 0;
  addMessageListener(`${message}:wait`, ({ data: { id, height, top } }) => {
    waiting = id;
    const { document } = content;
    const look = frames => {
      if (waiting != id || content?.document != document) {
        return;
      }
      const now = place();
      const isLoaded = document.readyState == "complete";
      const isHigh = now.height >= settings.height * height;
      const isThere = Math.abs(now.top - Math.min(top, now.height - content.innerHeight)) < 2;
      if (isHigh && (isThere || isLoaded)) {
        frames++;
      }
      if (frames > 2) {
        report("ready", id);
      } else {
        content.requestAnimationFrame(() => look(frames));
      }
    };
    look(0);
  });
}

/* ---- Pictures ----------------------------------------------------------- */

/* The last picture of each page in the history of the tabs, only in memory, and gone together
 * with the tab. The latest ones consist of the layers of the page, which costs no time. The
 * others are compressed. */
class Pictures {
  constructor(window, glass) {
    this.window = window;
    this.glass = glass;
    this.tabs = new WeakMap(); // key of a tab -> Map: ID of the history entry -> picture
    this.all = new Set();
    this.shown = null; // the one that a swipe needs right now
    window.addEventListener("unload", () => this.all.forEach(picture => this.release(picture)), { once: true });
  }

  entryOf(browser, index) {
    const history = browser.browsingContext?.sessionHistory;
    index ??= history?.index;
    return history && index >= 0 && index < history.count ? history.getEntryAtIndex(index) : null;
  }

  /* Takes the page as it is visible now. "place" has its height and scroll position. */
  async take(browser, place = { height: 0, top: 0 }, isQuick = false) {
    const page = browser.browsingContext?.currentWindowGlobal;
    const entry = this.entryOf(browser);
    const { width, height } = browser.getBoundingClientRect();
    if (!page || !entry || !width || !height) {
      return null;
    }
    const { ID: id } = entry;
    const { permanentKey: key } = browser;
    if (!this.tabs.has(key)) {
      this.tabs.set(key, new Map());
    }
    const pages = this.tabs.get(key);
    const last = pages.get(id);
    const now = Date.now();
    if (last && now - last.time < settings.fresh && last.width == width && last.height == height) {
      return last.ready;
    }
    const isVisible = browser == this.window.gBrowser.selectedBrowser;
    const layers = this.glass?.native?.layers;
    const kept = isVisible && layers?.enabled ? layers.keep() : null;
    const ground = isVisible ? this.glass?.groundColor : null;
    const picture = { id, width, height, place, ground, time: now, bytes: null, kept };
    picture.ready = isQuick && kept ? Promise.resolve(picture) : this.draw(picture, page).catch(() => ((picture.isDrawing = false), null));
    this.drop(last);
    pages.set(id, picture);
    this.all.add(picture);
    picture.pages = pages;
    this.trim();
    return picture.ready;
  }

  async draw(picture, page) {
    const { window } = this;
    picture.isDrawing = true;
    const bitmap = await page.drawSnapshot(null, window.devicePixelRatio, "transparent");
    const canvas = new window.OffscreenCanvas(bitmap.width, bitmap.height);
    canvas.getContext("bitmaprenderer").transferFromImageBitmap(bitmap);
    // Until the compressed picture exists, a swipe can use this one.
    picture.canvas = canvas;
    picture.isDrawing = false;
    const blob = await canvas.convertToBlob({ type: "image/webp", quality: settings.quality });
    picture.bytes = new Uint8Array(await blob.arrayBuffer());
    picture.canvas = null;
    this.trim();
    return picture;
  }

  find(browser, index) {
    const entry = this.entryOf(browser, index);
    return (entry && this.tabs.get(browser.permanentKey)?.get(entry.ID)) || null;
  }

  drop(picture) {
    if (picture) {
      this.all.delete(picture);
      picture.pages.delete(picture.id);
      this.release(picture);
    }
  }

  release(picture) {
    picture.kept?.discard();
    picture.kept = null;
  }

  /* The oldest pictures make room for new ones. "all" begins with them. */
  trim() {
    let [size, layers] = [0, 0];
    for (const { bytes, kept } of [...this.all].reverse()) {
      size += bytes?.length || 0;
      layers += kept?.size || 0;
    }
    for (const picture of this.all) {
      if (picture == this.shown) {
        continue;
      }
      if (layers > settings.layers && picture.kept) {
        layers -= picture.kept.size;
        this.release(picture);
      }
      if (size > settings.memory || !(picture.kept || picture.canvas || picture.bytes || picture.isDrawing)) {
        size -= picture.bytes?.length || 0;
        this.drop(picture);
      }
    }
  }

  forget(browser) {
    this.tabs.get(browser.permanentKey)?.forEach(picture => this.drop(picture));
    this.tabs.delete(browser.permanentKey);
  }
}

/* ---- Movement by Firefox ------------------------------------------------ */

/* Moves the pages with the elements of Firefox. PageSlide offers the same methods. */
class Stage {
  constructor(window) {
    this.window = window;
  }

  html(tag, parent) {
    const element = this.window.document.createElementNS("http://www.w3.org/1999/xhtml", tag);
    parent?.append(element);
    return element;
  }

  layer(name, parent) {
    const element = this.html("div", parent);
    element.className = name;
    return element;
  }

  /* An element with the picture of a page, or with its color as long as there is none. */
  sheet(picture, parent) {
    const { URL, Blob } = this.window;
    const sheet = this.layer("ct-swipe-page", parent);
    if (picture?.canvas) {
      const canvas = this.html("canvas", sheet);
      canvas.width = picture.canvas.width;
      canvas.height = picture.canvas.height;
      canvas.getContext("2d").drawImage(picture.canvas, 0, 0);
      canvas.style.width = `${picture.width}px`;
    } else if (picture?.bytes) {
      const image = this.html("img");
      image.src = URL.createObjectURL(new Blob([picture.bytes], { type: "image/webp" }));
      image.style.width = `${picture.width}px`;
      // It is only shown as a whole.
      image
        .decode()
        .then(
          () => sheet.append(image),
          () => {}
        )
        .then(() => URL.revokeObjectURL(image.src));
    }
    return sheet;
  }

  open({ browser, side, other, shade, shadow }) {
    this.close();
    const stack = browser.closest(".browserStack");
    const { width } = browser.getBoundingClientRect();
    Object.assign(this, { browser, stack, side, width, strength: { shade, shadow } });
    stack.setAttribute("ct-swiping", side > 0 ? "out" : "in");
    // Order: lower page, shade, shadow, upper page. The page of the tab is one of both.
    this.other = this.sheet(other, stack);
    this.shade = this.layer("ct-swipe-shade", stack);
    this.shadow = this.layer("ct-swipe-shadow", stack);
    const stops = STOPS.map(([place, alpha]) => `rgb(0 0 0 / ${alpha}) ${place * 100}%`);
    this.shadow.style.background = `linear-gradient(to left, ${stops.join(", ")})`;
  }

  /* One position of both pages, from 0 to 1. */
  show(progress) {
    const { side, width, browser, front, other, shade, shadow, strength } = this;
    const { devicePixelRatio: ratio } = this.window;
    const shift = Math.round(width * progress * ratio) / ratio;
    const place = `translateX(${side > 0 ? shift : width - shift}px)`;
    (side > 0 ? front || browser : other).style.transform = place;
    shadow.style.transform = place;
    shadow.style.opacity = Math.min(1, (width - shift) / strength.shadow.width) * strength.shadow.opacity;
    shade.style.opacity = (side > 0 ? 1 - progress : progress) * strength.shade;
  }

  /* The page navigates already. A picture of the old one continues the motion. */
  cover(current) {
    if (current) {
      this.front = this.sheet(current, this.stack);
      this.front.classList.add("ct-swipe-cover");
      this.stack.setAttribute("ct-swipe-covered", "");
      this.browser.style.transform = "";
    }
    return !!current;
  }

  /* The remaining positions, one for each moment. */
  run(way, rate) {
    const { window, stack } = this;
    const start = window.performance.now();
    const step = now => {
      if (this.stack == stack && !this.hasArrived) {
        const place = (Math.max(0, now - start) / 1000) * rate;
        const index = Math.min(way.length - 1, Math.floor(place));
        const next = Math.min(way.length - 1, index + 1);
        this.show(way[index] + (way[next] - way[index]) * (place - Math.floor(place)));
        window.requestAnimationFrame(step);
      }
    };
    this.show(way[0]);
    window.requestAnimationFrame(step);
  }

  /* The motion is over. The picture of the new page stays in front of the real one. */
  arrive() {
    this.hasArrived = true;
    this.stack.setAttribute("ct-swiping", "done");
    this.other.style.transform = this.browser.style.transform = "";
    [this.front, this.shadow, this.shade].forEach(element => element?.remove());
  }

  close() {
    if (this.stack) {
      [this.other, this.front, this.shadow, this.shade].forEach(element => element?.remove());
      this.browser.style.transform = "";
      this.stack.removeAttribute("ct-swiping");
      this.stack.removeAttribute("ct-swipe-covered");
    }
    this.stack = this.front = this.hasArrived = null;
  }
}

/* ---- Gesture ------------------------------------------------------------ */

export class PageSwipe {
  constructor(bar) {
    this.bar = bar;
    this.window = bar.window;
    this.document = bar.document;
    this.gBrowser = bar.gBrowser;
    const layers = bar.glass?.native?.layers;
    this.pictures = new Pictures(this.window, bar.glass);
    this.stages = { firefox: new Stage(this.window), macos: layers && new PageSlide(layers) };
    this.swipe = null;
    this.count = 0;
    this.watchPages();
    this.replaceAnimation();
  }

  get enabled() {
    return Services.prefs.getBoolPref(FLAG, true) && !this.window.gReduceMotion;
  }

  watchPages() {
    const { gBrowser, window } = this;
    const take = (browser, place) => this.enabled && this.pictures.take(browser, place);
    const listen = (name, action) =>
      window.messageManager.addMessageListener(`${MESSAGE}:${name}`, ({ target, data }) => action(target, data));

    listen("leaving", (browser, place) => browser == gBrowser.selectedBrowser && take(browser, place));
    listen("here", browser => this.expect(browser));
    listen("ready", (browser, id) => id == this.swipe?.id && this.finish());
    const code = `(${script})(${JSON.stringify(MESSAGE)}, ${JSON.stringify(settings)})`;
    window
      .getGroupMessageManager("browsers")
      .loadFrameScript(`data:application/javascript;charset=utf-8,${encodeURIComponent(code)}`, true);

    gBrowser.addTabsProgressListener({
      onStateChange: (browser, progress, request, flags) => {
        const { STATE_START, STATE_IS_NETWORK } = Ci.nsIWebProgressListener;
        if (progress.isTopLevel && flags & STATE_START && flags & STATE_IS_NETWORK) {
          if (browser == gBrowser.selectedBrowser && !this.swipe) {
            take(browser);
          }
        }
      },
      onLocationChange: (browser, progress, request, uri, flags) => {
        if (progress.isTopLevel && flags & Ci.nsIWebProgressListener.LOCATION_CHANGE_SAME_DOCUMENT) {
          this.expect(browser);
        }
      },
    });
    // The buttons and keys for the history.
    for (const name of ["goBack", "goForward", "gotoIndex"]) {
      const original = gBrowser[name];
      gBrowser[name] = (...args) => {
        this.swipe || take(gBrowser.selectedBrowser);
        return original.apply(gBrowser, args);
      };
    }
    gBrowser.tabContainer.addEventListener("TabClose", ({ target }) => this.pictures.forget(target.linkedBrowser));
    gBrowser.tabContainer.addEventListener("TabSelect", () => this.finish(true));
  }

  /* Firefox calls these methods during a swipe: once at its start, for each movement, and
   * at the end. After a swipe that navigates, onSwipe follows. */
  replaceAnimation() {
    const { gHistorySwipeAnimation: animation, gGestureSupport: gestures } = this.window;
    if (!animation || !gestures?.processSwipeEvent) {
      return;
    }
    const { startAnimation, updateAnimation, stopAnimation, isAnimationRunning } = animation;
    const { processSwipeEvent } = gestures;

    animation.startAnimation = (...args) => {
      this.finish(true);
      if (!animation.active || !this.enabled) {
        startAnimation.apply(animation, args);
        return;
      }
      animation._removeBoxes();
      animation._canGoBack = animation.canGoBack();
      animation._canGoForward = animation.canGoForward();
      this.begin();
    };
    animation.updateAnimation = value => (this.swipe ? this.follow(value) : updateAnimation.call(animation, value));
    animation.stopAnimation = () => (this.swipe ? this.release() : stopAnimation.call(animation));
    animation.isAnimationRunning = () => !!this.swipe || isAnimationRunning.call(animation);
    gestures.processSwipeEvent = (event, direction) => {
      const navigate = () => processSwipeEvent.call(gestures, event, direction);
      if (this.swipe?.side) {
        this.complete(navigate);
      } else {
        navigate();
      }
    };
  }

  /* The page to which Firefox would go. It skips those that the user has never touched. */
  targetIndex(step) {
    const history = this.gBrowser.selectedBrowser.browsingContext.sessionHistory;
    const last = history.count - 1;
    const canSkip = Services.prefs.getBoolPref("browser.navigation.requireUserInteraction", false);
    let index = history.index + step;
    while (canSkip && index > 0 && index < last && !history.getEntryAtIndex(index).hasUserInteraction) {
      index += step;
    }
    return index;
  }

  begin() {
    const browser = this.gBrowser.selectedBrowser;
    const { width } = browser.getBoundingClientRect();
    const swipe = {
      id: ++this.count,
      browser,
      width,
      stage: this.stages.macos?.layers.enabled ? this.stages.macos : this.stages.firefox,
      side: 0, // 1: the page moves to the right, -1: another one comes from there
      progress: 0,
      speed: 0,
      time: 0,
      current: null, // picture of this page
    };
    this.swipe = swipe;
    this.setTracker({ [TOLERANCE]: "1000000" });
    this.pictures.take(browser, undefined, true).then(picture => (swipe.current = picture));
  }

  /* Changes the values of Firefox for this swipe. Without new ones, the original ones return. */
  setTracker(values) {
    const branch = Services.prefs.getDefaultBranch(TRACKER);
    this.original ??= Object.fromEntries([TOLERANCE, SPEED].map(name => [name, branch.getStringPref(name, "")]));
    for (const [name, value] of Object.entries(values || this.original)) {
      if (value && branch.getStringPref(name, "") != value) {
        branch.setStringPref(name, value);
      }
    }
  }

  setUp(side) {
    const { swipe } = this;
    const { gHistorySwipeAnimation: animation } = this.window;
    const isBack = side > 0 == animation.isLTR;
    swipe.side = side;
    swipe.index = this.targetIndex(isBack ? -1 : 1);
    swipe.target = this.pictures.find(swipe.browser, swipe.index);
    this.pictures.shown = swipe.target;
    const { shade, shadow: opacity, shadowWidth: width } = settings;
    const shadow = { opacity, width, stops: STOPS };
    const ground = this.bar.glass?.groundColor;
    this.tryNative(() => swipe.stage.open({ browser: swipe.browser, side, other: swipe.target, ground, shade, shadow }));
  }

  /* If macOS does not answer as expected, Firefox moves the pages from now on. */
  tryNative(action) {
    const { swipe, stages } = this;
    try {
      return action();
    } catch (error) {
      if (swipe.stage != stages.macos) {
        throw error;
      }
      console.error("Kalahari: swipe", error);
      stages.macos = null;
      swipe.side = 0;
      this.finish(true);
      try {
        swipe.stage.close();
      } catch {
        // Whatever is left disappears together with the window.
      }
      return null;
    }
  }

  follow(value) {
    const { swipe } = this;
    if (swipe.isOver) {
      return;
    }
    const { gHistorySwipeAnimation: animation, performance } = this.window;
    const canGo = animation._willGoBack(value) || animation._willGoForward(value);
    const side = canGo ? Math.sign(value) : 0;
    if (side && side != swipe.side) {
      this.setUp(side);
    }
    const progress = canGo ? Math.abs(value) : 0;
    const now = performance.now();
    // The last event only says that the fingers are up.
    if (progress != swipe.progress) {
      swipe.speed = swipe.time ? ((progress - swipe.progress) / Math.max(8, now - swipe.time)) * 1000 : 0;
      swipe.time = now;
      this.setTracker({ [SPEED]: swipe.speed < 0 ? "0" : this.original[SPEED] });
      if (swipe.speed < 0 && Math.abs(progress - QUARTER) < 1e-6) {
        return; // the first one on the way back can still be wrong
      }
    }
    this.show(progress);
  }

  show(progress) {
    const { swipe } = this;
    if (!swipe) {
      return; // macOS has just refused
    }
    swipe.progress = progress;
    if (swipe.side) {
      this.tryNative(() => swipe.stage.show(progress));
    }
  }

  /* The fingers are up and the page goes. The real one navigates at once, below a picture
   * of what is still visible. */
  complete(navigate) {
    const { swipe, window } = this;
    swipe.isOver = true;
    const isBack = swipe.speed < 0;
    if (window.performance.now() - swipe.time > settings.pause) {
      swipe.speed = 0;
    }
    if (isBack) {
      this.cancel();
      return;
    }
    const go = () => {
      this.bar.glass?.leave();
      navigate();
      swipe.isWaiting = true;
      const { height = 0, top = 0 } = swipe.target?.place || {};
      swipe.expected = { id: swipe.id, height, top };
      window.setTimeout(() => this.swipe == swipe && this.finish(true), settings.patience);
    };
    const way = this.way(swipe);
    const isCovered = this.tryNative(() => {
      const covered = swipe.stage.cover(swipe.current);
      swipe.stage.run(way, settings.rate);
      return covered;
    });
    if (isCovered || this.swipe != swipe) {
      go();
    }
    window.setTimeout(() => this.swipe == swipe && this.arrive(isCovered ? null : go), ((way.length - 1) / settings.rate) * 1000 + 8);
  }

  /* The fingers have moved back at the end. The page returns to its place. */
  cancel() {
    const { swipe, window } = this;
    const { progress, speed, width } = swipe;
    const way = this.way({ progress: 1 - progress, speed: -speed, width }).map(place => 1 - place);
    this.tryNative(() => swipe.stage.run(way, settings.rate));
    window.setTimeout(() => this.swipe == swipe && this.finish(true), ((way.length - 1) / settings.rate) * 1000 + 8);
  }

  /* The remaining part of the way with the spring of WebKit, one position for each frame. */
  way({ progress, speed, width }) {
    const { stiffness: k, rate } = settings;
    const way = [progress];
    let rest = progress - 1;
    while (rest < -0.5 / width && way.length < 2 * rate) {
      const slope = speed + k * rest;
      const decay = Math.exp(-k / rate);
      rest = Math.min(0, (rest + slope / rate) * decay);
      speed = (speed - (k * slope) / rate) * decay;
      way.push(1 + rest);
    }
    return [...way, 1];
  }

  /* The motion is over. The picture of the new page stays in front of the real one. */
  arrive(go) {
    const { swipe } = this;
    this.tryNative(() => swipe.stage.arrive());
    swipe.hasArrived = true;
    go?.();
    if (swipe.isReady) {
      this.finish();
    }
  }

  /* A page has been loaded or shown again. Is it the one that is expected? */
  expect(browser) {
    const { swipe } = this;
    if (swipe?.isWaiting && browser == swipe.browser) {
      const { sessionHistory } = browser.browsingContext;
      if (sessionHistory.index == swipe.index) {
        browser.messageManager.sendAsyncMessage(`${MESSAGE}:wait`, swipe.expected);
      }
    }
  }

  /* The fingers are up without a result. Firefox has already moved the page back. */
  release() {
    if (this.swipe && !this.swipe.isOver) {
      const { swipe, window } = this;
      // onSwipe calls this as well, directly before it navigates.
      window.queueMicrotask(() => this.swipe == swipe && !swipe.isOver && this.finish(true));
    }
  }

  finish(atOnce) {
    const { swipe } = this;
    if (swipe) {
      if (swipe.isWaiting && !swipe.hasArrived && !atOnce) {
        swipe.isReady = true;
        return;
      }
      this.swipe = this.pictures.shown = null;
      this.setTracker();
      this.bar.glass?.stay();
      swipe.side && swipe.stage.close();
    }
  }
}
