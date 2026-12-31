/* Kalahari, script part. It adds to style.css what a stylesheet
 * cannot do. It makes no network requests.
 *
 *   Glass    the bar takes its color from the page and shows a blurred picture of
 *            what has scrolled out of view above it (page-glass.sys.mjs). On macOS,
 *            the buttons are real Liquid Glass (liquid-glass.sys.mjs).
 *   Domain   at rest, the active tab shows its icon and its domain only.
 *   Pill     a click on the active tab edits the address.
 *   Motion   tabs glide, and a dragged tab follows the pointer (tab-motion.sys.mjs).
 *   Strip    the strip ends behind the last tab until the pointer leaves it.
 *   Panel    the suggestions below the address are translucent.
 *   Domain   also shows the words of a search (search-tab.sys.mjs).
 *   Page     one button in the address field contains everything that belongs to the page
 *            (page-menu.sys.mjs, panel-shape.sys.mjs).
 *   Swipe    a swipe to the previous page moves the page itself (page-swipe.sys.mjs).
 *   Menu     "View > Tab Layout" offers Compact, Separate and Vertical (layout.sys.mjs).
 *   Groups   the strip contains the tabs of one group (tab-groups.sys.mjs).
 *   Toolbar  an untouched toolbar has the buttons of Safari (toolbar.sys.mjs, share-button.sys.mjs).
 *   Column   the vertical tabs, the edge of their column and the sidebar button behave as in
 *            Safari (tab-column.sys.mjs).
 */

import { PageGlass } from "chrome://kalahari/content/page-glass.sys.mjs";
import { PageMenu } from "chrome://kalahari/content/page-menu.sys.mjs";
import { PageSwipe } from "chrome://kalahari/content/page-swipe.sys.mjs";
import { MAGNIFIER, SearchTab } from "chrome://kalahari/content/search-tab.sys.mjs";
import { TabColumn } from "chrome://kalahari/content/tab-column.sys.mjs";
import { TabGroups } from "chrome://kalahari/content/tab-groups.sys.mjs";
import { TabMotion } from "chrome://kalahari/content/tab-motion.sys.mjs";
import { LAYOUT, VERTICAL, Layout } from "chrome://kalahari/content/layout.sys.mjs";
import { Settings } from "chrome://kalahari/content/settings.sys.mjs";
import { ShareButton } from "chrome://kalahari/content/share-button.sys.mjs";
import { isFlat } from "chrome://kalahari/content/style.sys.mjs";
import { Toolbar } from "chrome://kalahari/content/toolbar.sys.mjs";

const CONTENT = "chrome://kalahari/content/";

// The picture below the suggestions: its scale, how far it reaches out of the panel, its
// height in px, and the time in ms until the next one. The stylesheet has the same numbers.
const PANEL = { scale: 0.25, reach: 64, height: 800, pause: 400 };

// The end of editing, measured in Safari. The icon starts 11px after the edge of the tab, and the
// domain has a shorter way. It fades in on top of this, unless the Escape key was the reason.
const EDITED = { start: 11, domain: 0.56, duration: 375, fade: 270, easing: "linear(0, 0.5 20%, 0.85 40%, 0.96 60%, 0.99 80%, 1)" };

class Kalahari {
  constructor(window) {
    this.window = window;
    this.document = window.document;
    this.root = this.document.documentElement;
    this.gBrowser = window.gBrowser;
    this.tabs = window.gBrowser.tabContainer;
    this.toolbox = window.gNavToolbox;

    const { windowUtils } = window;
    windowUtils.loadSheetUsingURIString(CONTENT + "script.css", windowUtils.USER_SHEET);
    windowUtils.loadSheetUsingURIString(CONTENT + "parts.css", windowUtils.AUTHOR_SHEET);
    windowUtils.loadSheetUsingURIString(CONTENT + "flat.css", windowUtils.USER_SHEET);
    this.count();
    for (const part of ["Glass", "Domain", "Pill", "Motion", "Strip", "Panel", "Page", "Swipe", "Menu", "Column", "Groups"]) {
      try {
        this["init" + part]();
        this.root.setAttribute("ct-" + part.toLowerCase(), "");
      } catch (error) {
        console.error("Kalahari:", part, error);
      }
    }
    this.watchLayout();
  }

  /* The widths of the tabs follow from their number. The stylesheets of Firefox ESR 153
   * cannot count them yet, and later versions would also count the tabs of the other groups. */
  count() {
    this.canCount = this.window.CSS.supports("width", "calc(1px * sibling-count())");
    new this.window.MutationObserver(() => this.countTabs()).observe(this.tabs.arrowScrollbox, { childList: true });
    this.countTabs();
  }

  countTabs() {
    const strip = this.tabs.arrowScrollbox;
    // The last child is not a tab.
    const isDivided = this.tabs.querySelector("tab-group[ct-flat]");
    const own = this.canCount ? "" : strip.childElementCount;
    const count = isDivided ? this.gBrowser.tabs.filter(tab => !tab.pinned && !tab.hasAttribute("ct-other")).length + 1 : own;
    if (this.counted !== count) {
      this.counted = count;
      strip.style.setProperty("--ct-siblings", count);
    }
  }

  html(tag, id, parent) {
    const element = this.document.createElementNS("http://www.w3.org/1999/xhtml", tag);
    element.id = id;
    parent.append(element);
    return element;
  }

  get enabled() {
    return !this.root.hasAttribute("customizing");
  }

  /* The three layouts of Safari. In "compact", the active tab is the address field as well. In
   * "separate", the tabs have a row of their own, and in "vertical", they are in the sidebar
   * of Firefox. */
  get layout() {
    if (this.tabs.verticalMode) {
      return "vertical";
    }
    return Services.prefs.getStringPref(LAYOUT, "compact") == "separate" ? "separate" : "compact";
  }

  get isCompact() {
    return this.layout == "compact";
  }

  get isVertical() {
    return this.layout == "vertical";
  }

  initPage() {
    this.page = new PageMenu(this);
  }

  initMenu() {
    Layout.addMenu(this.document);
  }

  initGroups() {
    this.groups = new TabGroups(this);
  }

  initColumn() {
    this.column = new TabColumn(this);
  }

  watchLayout() {
    const update = () => {
      this.updateDomain();
      this.motion.remember();
      this.column.update();
      this.page.update();
      this.groups.update();
      this.glass.look = null;
      this.glass.draw();
    };
    // The stylesheets hear of the change at the same time.
    const observer = () => this.window.requestAnimationFrame(update);
    for (const name of [LAYOUT, VERTICAL]) {
      Services.prefs.addObserver(name, observer);
      this.window.addEventListener("unload", () => Services.prefs.removeObserver(name, observer), { once: true });
    }
    // The tabs move into the sidebar a moment later.
    new this.window.MutationObserver(update).observe(this.tabs, { attributes: true, attributeFilter: ["orient"] });
  }

  /* ---- Glass ----------------------------------------------------------- */

  initGlass() {
    this.glass = new PageGlass(this);
  }

  /* ---- Domain ---------------------------------------------------------- */

  initDomain() {
    const { gBrowser } = this;
    this.urlbar = this.document.getElementById("urlbar");
    const group = this.html("div", "ct-address", this.urlbar.querySelector(".urlbar-input-container"));
    this.icon = this.html("img", "ct-icon", group);
    this.icon.addEventListener("error", () => this.setIcon(null));
    this.search = new SearchTab(this, group);
    this.domain = this.html("span", "ct-domain", group);

    const update = () => this.updateDomain();
    this.tabs.addEventListener("TabSelect", update);
    this.tabs.addEventListener("TabAttrModified", event => {
      if (event.target == gBrowser.selectedTab) {
        update();
      }
    });
    gBrowser.addProgressListener({
      QueryInterface: ChromeUtils.generateQI(["nsIWebProgressListener", "nsISupportsWeakReference"]),
      onLocationChange: update,
    });
    update();
    this.watchEditing(group);
  }

  /* When the address loses the focus, the icon and the domain glide from the start of the tab
   * back to its middle. */
  watchEditing(group) {
    const { window, gBrowser, urlbar } = this;
    let last = null; // the tab with the focused address
    let escaped = 0;
    window.addEventListener("keydown", event => event.key == "Escape" && (escaped = Date.now()), true);
    new window.MutationObserver(() => {
      if (urlbar.hasAttribute("focused")) {
        last = gBrowser.selectedTab;
        return;
      }
      const isSame = last == gBrowser.selectedTab;
      last = null;
      if (!isSame || !this.isCompact || window.gReduceMotion || group.getClientRects().length == 0) {
        return;
      }
      const tab = gBrowser.selectedTab.getBoundingClientRect();
      const box = group.getBoundingClientRect();
      const { start, domain, duration, fade, easing } = EDITED;
      const way = window.RTL_UI ? tab.right - start - box.right : tab.left + start - box.left;
      this.icon.animate([{ translate: `${way}px` }, {}], { duration, easing });
      this.domain.animate([{ translate: `${way * domain}px` }, {}], { duration, easing });
      if (Date.now() - escaped > 200) {
        this.domain.animate([{ opacity: 0 }, {}], { duration: fade });
      }
    }).observe(urlbar, { attributes: true, attributeFilter: ["focused"] });
  }

  updateDomain() {
    const { currentURI: uri, selectedTab } = this.gBrowser;
    ShareButton.update(this.window);
    const words = this.search.update();
    const domain = words ?? this.nameOf(uri, selectedTab);
    // The marks keep the order of the characters, see "direction" in the stylesheet.
    this.domain.textContent = domain && `\u200E${domain}\u200E`;
    if (domain) {
      this.urlbar.setAttribute("ct-domain", /^https?$/.test(uri.scheme) ? "" : "name");
    } else {
      this.urlbar.removeAttribute("ct-domain");
    }
    this.setIcon(words && !this.search.isNamed ? MAGNIFIER : selectedTab.getAttribute("image"));
  }

  /* What the active tab shows at rest: the domain of a website, or the name of a page
   * of Firefox or of an extension. No website can choose such a name for itself.
   * Everything else keeps its full address. */
  nameOf(uri, tab) {
    if (/^https?$/.test(uri.scheme)) {
      return uri.displayHostPort.replace(/^www\.(?=[^.]+\.)/, "");
    }
    if (uri.scheme == "moz-extension") {
      return WebExtensionPolicy.getByHostname(uri.host)?.name || "";
    }
    if (uri.scheme == "about") {
      const article = /^about:reader\?.*\burl=([^&]+)/.exec(uri.spec);
      if (article) {
        return this.nameOf(Services.io.newURI(decodeURIComponent(article[1])), tab);
      }
      return this.window.isBlankPageURL(uri.spec) ? "" : tab.label;
    }
    return "";
  }

  setIcon(source) {
    source ||= "chrome://global/skin/icons/defaultFavicon.svg";
    if (this.icon.getAttribute("src") != source) {
      this.icon.setAttribute("src", source);
    }
  }

  /* ---- Pill ------------------------------------------------------------ */

  initPill() {
    const { window, gBrowser } = this;
    let pressed = null;
    const isPlain = event =>
      event.button == 0 &&
      !(event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) &&
      !event.target.closest?.(".tab-close-button, .tab-audio-button, .tab-icon-overlay");

    this.tabs.addEventListener(
      "mousedown",
      event => {
        const tab = event.target.closest?.(".tabbrowser-tab");
        pressed = tab?.selected && isPlain(event) ? { tab, event } : null;
      },
      true
    );
    this.tabs.addEventListener("click", event => {
      const tab = event.target.closest?.(".tabbrowser-tab");
      if (this.enabled && this.isCompact && tab && tab == pressed?.tab && tab == gBrowser.selectedTab && isPlain(event)) {
        // As after Command-L, Firefox now shows the complete address.
        window.gURLBar._untrimOnFocusAfterKeydown = true;
        window.gURLBar.select();
        window.gURLBar._untrimOnFocusAfterKeydown = false;
        window.gURLBar.inputField.scrollLeft = 0;
        // Firefox opens the suggestions for the press, not for the click.
        window.gURLBar.view?.autoOpen?.({ event: pressed.event });
      }
      pressed = null;
    });
  }

  /* ---- Motion ---------------------------------------------------------- */

  initMotion() {
    this.motion = new TabMotion(this);
  }

  /* ---- Strip ----------------------------------------------------------- */

  /* Tabs that are closed with the mouse leave the others as wide as they are, so that the
   * next one arrives below the pointer. The strip ends behind the last tab. As soon as
   * the pointer leaves the bar, all of them get their usual width again. */
  initStrip() {
    const { tabs, toolbox, window } = this;
    const strip = tabs.arrowScrollbox;
    // In the Separate layout, only a horizontal movement scrolls the tabs.
    tabs.addEventListener(
      "wheel",
      event => this.enabled && this.layout == "separate" && Math.abs(event.deltaY) > Math.abs(event.deltaX) && event.stopPropagation(),
      true
    );
    const { _lockTabSizing, _unlockTabSizing } = tabs;
    let widths = null;

    const set = (element, name, value) => element.style.setProperty(name, value, "important");
    const widthOf = tab => {
      const { left, right } = this.motion.places.get(tab);
      return right.rest - left.rest;
    };

    const freeze = closing => {
      const { places } = this.motion;
      const { selectedTab } = this.gBrowser;
      if (!widths) {
        const isOther = tab => !tab.pinned && places.has(tab) && tab != selectedTab;
        const other = isOther(closing) ? closing : this.gBrowser.visibleTabs.find(isOther);
        const { marginLeft, marginRight } = window.getComputedStyle(strip);
        widths = {
          other: other ? widthOf(other) : 0,
          active: selectedTab.pinned || !places.has(selectedTab) ? 0 : widthOf(selectedTab),
        };
        set(strip, "margin-left", marginLeft);
        set(strip, "margin-right", marginRight);
        set(strip, "--ct-active-width", `${widths.active}px`);
        toolbox.setAttribute("ct-frozen", "");
      }
      const count = this.gBrowser.visibleTabs.filter(tab => !tab.pinned && !tab.closing).length;
      set(strip, "max-width", `${widths.active + widths.other * (widths.active ? count - 1 : count)}px`);
      this.motion.glide();
    };

    const release = () => {
      if (!widths) {
        return;
      }
      widths = null;
      toolbox.removeAttribute("ct-frozen");
      for (const name of ["margin-left", "margin-right", "max-width", "--ct-active-width"]) {
        strip.style.removeProperty(name);
      }
      this.motion.glide();
    };

    tabs._lockTabSizing = (closing, ...args) => {
      _lockTabSizing.call(tabs, closing, ...args);
      const isPlain = !tabs.querySelector("tab-group:not([ct-flat]), tab-split-view-wrapper");
      if (this.enabled && !this.isVertical && isPlain && tabs._hasTabTempMaxWidth && this.motion.places.has(closing)) {
        freeze(closing);
      }
    };
    tabs._unlockTabSizing = (...args) => {
      _unlockTabSizing.apply(tabs, args);
      release();
    };
    new window.ResizeObserver(() => {
      this.findSlot();
      this.motion.drag || this.motion.gliding || this.motion.remember();
    }).observe(tabs);
    // These two come and go with every page. macOS can ask for a new picture of the window
    // before Firefox reports new sizes, so the place has to be right at once.
    const buttons = new window.MutationObserver(() => this.findSlot());
    for (const id of ["back-button", "forward-button"]) {
      const button = this.document.getElementById(id);
      button && buttons.observe(button, { attributes: true, attributeFilter: ["disabled"] });
    }
    // Firefox itself waits until the pointer moves above the page.
    toolbox.addEventListener("mouseleave", () => widths && tabs._unlockTabSizing());
  }

  /* The space for the strip starts here. Few tabs need this to be in the middle. */
  findSlot() {
    const { left, right } = this.tabs.getBoundingClientRect();
    const start = `${this.root.matches(":-moz-locale-dir(rtl)") ? this.window.innerWidth - right : left}px`;
    if (start != this.slotStart) {
      this.slotStart = start;
      this.toolbox.style.setProperty("--ct-slot-start", start);
    }
  }

  /* ---- Panel ----------------------------------------------------------- */

  /* Firefox ESR 153 cannot blur a page below its own elements. A small picture of the page
   * in the background of the panel has the same effect. */
  initPanel() {
    if (!sheets.includes("esr.css")) {
      return;
    }
    const { window, gBrowser, urlbar } = this;
    const view = urlbar.querySelector(".urlbarView");
    const canvas = this.html("canvas", "ct-panel-page", view);
    const context = canvas.getContext("2d");
    const { scale, reach, height, pause } = PANEL;
    let timer = 0;

    const draw = async () => {
      window.clearTimeout(timer);
      const browser = gBrowser.selectedBrowser;
      const page = browser.browsingContext?.currentWindowGlobal;
      if (!urlbar.hasAttribute("open") || !page || isFlat()) {
        return;
      }
      const picture = await page.drawSnapshot(null, scale, this.glass?.ground || "white").catch(() => null);
      if (picture && browser == gBrowser.selectedBrowser) {
        const place = view.getBoundingClientRect();
        const { left, top } = browser.getBoundingClientRect();
        const width = Math.round((place.width + 2 * reach) * scale);
        if (canvas.width != width) {
          canvas.width = width;
          canvas.height = Math.round((height + 2 * reach) * scale);
        }
        context.clearRect(0, 0, canvas.width, canvas.height);
        const x = (left - place.left + reach) * scale;
        const y = (top - place.top + reach) * scale;
        // The first row of the page continues up to the edge, so that the blur stays opaque.
        context.drawImage(picture, 0, 0, picture.width, 1, x, 0, picture.width, y + 1);
        context.drawImage(picture, x, y);
        picture.close();
      }
      window.clearTimeout(timer);
      timer = window.setTimeout(draw, pause);
    };
    new window.MutationObserver(draw).observe(urlbar, { attributes: true, attributeFilter: ["open"] });
  }

  /* ---- Swipe ----------------------------------------------------------- */

  initSwipe() {
    this.swipe = new PageSwipe(this);
  }
}

/* ---- Start -------------------------------------------------------------- */

let sheets = [];

function isBrowser(window) {
  const { documentElement: root } = window.document;
  return (
    root.getAttribute("windowtype") == "navigator:browser" &&
    window.toolbar.visible &&
    !root.hasAttribute("taskbartab") &&
    !root.hasAttribute("mini-window")
  );
}

/* A window gets its stylesheets before it is visible. */
function dress(window) {
  if (!window.KalahariSheets) {
    window.KalahariSheets = sheets;
    for (const name of sheets) {
      window.windowUtils.loadSheetUsingURIString(CONTENT + name, window.windowUtils.USER_SHEET);
    }
  }
}

function attach(window) {
  if (isBrowser(window) && !window.Kalahari) {
    Toolbar.arrange();
    window.Kalahari = new Kalahari(window);
  }
}

const observers = {
  "browser-window-before-show": dress,
  "browser-delayed-startup-finished": attach,
};

/* Called once, with the names of the stylesheets for this version of Firefox. flat.css follows after
 * the styles of the script, which it changes as well. */
export function start(names) {
  sheets = names;
  Settings.start();
  Layout.start();
  Toolbar.start();
  for (const [topic, observer] of Object.entries(observers)) {
    Services.obs.addObserver(observer, topic);
  }
  for (const window of Services.wm.getEnumerator("navigator:browser")) {
    dress(window);
    if (window.gBrowserInit?.delayedStartupFinished) {
      attach(window);
    }
  }
}

export function stop() {
  for (const window of Services.wm.getEnumerator("navigator:browser")) {
    window.Kalahari?.groups?.release();
  }
  Settings.stop();
  Toolbar.stop();
  Layout.stop();
  for (const [topic, observer] of Object.entries(observers)) {
    Services.obs.removeObserver(observer, topic);
  }
}
