/* The home page as in Safari: one material fills the whole window, so that the desktop shines
 * through it, and the bar is only a little lighter than the page. On macOS, the system provides
 * this material, and on Linux the stylesheet.
 *
 * The page stays as it is, apart from its plain background. With a wallpaper, or in a window
 * that cannot be transparent, nothing changes.
 */

const PAGES = /^about:(newtab|home)\b/;
const ICON = "chrome://branding/content/icon32.png"; // the icon that Firefox gives to these pages

const STYLE = `@-moz-document url-prefix("about:newtab"), url-prefix("about:home") {
  :root,
  body:not(.lightWallpaper, .darkWallpaper) {
    background-color: transparent !important;
  }
}`;

let isLoaded = false;

export class StartPage {
  constructor({ window, gBrowser }, onChange) {
    this.window = window;
    this.gBrowser = gBrowser;
    this.onChange = onChange;
    this.isLeaving = false; // until the page that comes after the home page is visible
    if (!isLoaded) {
      isLoaded = true;
      const service = Cc["@mozilla.org/content/style-sheet-service;1"].getService(Ci.nsIStyleSheetService);
      service.loadAndRegisterSheet(Services.io.newURI("data:text/css," + encodeURIComponent(STYLE)), service.USER_SHEET);
    }
    gBrowser.addTabsProgressListener({
      onLocationChange: (browser, progress) => {
        if (!progress.isTopLevel) {
          return;
        }
        if (browser != gBrowser.selectedBrowser) {
          this.prepare(browser);
          return;
        }
        if (browser.hasAttribute("transparent") && !this.isSelected) {
          this.leave();
        } else {
          this.prepare(browser);
        }
        onChange();
      },
    });
    // Firefox loads the page for the next new tab in advance.
    new window.MutationObserver(() => this.prepare(gBrowser.preloadedBrowser)).observe(gBrowser.tabpanels, { childList: true });
    [...gBrowser.browsers, gBrowser.preloadedBrowser].forEach(browser => this.prepare(browser));
    gBrowser.tabContainer.addEventListener("TabOpen", ({ target }) => this.prepare(target.linkedBrowser));
  }

  /* Whether a tab shows the home page. If two tabs are opened quickly, Firefox has not
   * prepared the second one. Its address is empty until the page arrives, whereas its icon
   * is known from the beginning. */
  isHome(browser) {
    const url = browser.currentURI?.spec;
    return PAGES.test(url) || (url == "about:blank" && browser.mIconURL == ICON);
  }

  /* Without this attribute, Firefox puts an opaque color behind every page. */
  prepare(browser) {
    const isNext = browser == this.gBrowser.preloadedBrowser;
    browser?.toggleAttribute("transparent", isNext ? PAGES.test(this.window.BROWSER_NEW_TAB_URL) : this.isHome(browser));
  }

  /* The next page needs a moment until it is visible. The material stays until then, since
   * there would be a white flash otherwise. */
  leave() {
    this.isLeaving = true;
    this.window.clearTimeout(this.timer);
    this.timer = this.window.setTimeout(() => this.arrive(), 600);
  }

  arrive() {
    if (this.isLeaving) {
      this.isLeaving = false;
      this.window.clearTimeout(this.timer);
      this.prepare(this.gBrowser.selectedBrowser);
      this.onChange();
    }
  }

  get isSelected() {
    return this.isHome(this.gBrowser.selectedBrowser);
  }
}
