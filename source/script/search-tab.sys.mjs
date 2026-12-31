/* Tabs with the results of a search.
 *
 * Firefox keeps the words of a search in the address field, if this setting is active. At rest,
 * Safari shows a magnifier and these words, and so does this add-on. With a flag, the field also
 * names the search engine, in the same way for all of them. A click on this name opens a menu
 * with all search engines, which repeats the search with another one.
 */

const FLAG = "kalahari.search.engine";
export const MAGNIFIER = "chrome://global/skin/icons/search-glass.svg";

export class SearchTab {
  constructor(bar, group) {
    this.bar = bar;
    this.window = bar.window;
    this.document = bar.document;
    this.gBrowser = bar.gBrowser;

    this.button = bar.html("span", "ct-engine", group);
    const glass = bar.html("img", "ct-engine-glass", this.button);
    glass.src = MAGNIFIER;
    this.name = bar.html("span", "ct-engine-name", this.button);
    this.close = bar.html("img", "ct-engine-close", group);
    this.close.src = "chrome://global/skin/icons/close.svg";

    const { window, bar: { urlbar } } = this;
    const update = () => bar.updateDomain();
    new window.MutationObserver(update).observe(urlbar, { attributes: true, attributeFilter: ["persistsearchterms"] });
    Services.prefs.addObserver(FLAG, update);
    window.addEventListener("unload", () => Services.prefs.removeObserver(FLAG, update), { once: true });

    // A press on these parts does not start the editing of the address.
    window.addEventListener("mousedown", event => this.press(event), true);
  }

  /* What Firefox remembers about the search in the active tab, or null. */
  get search() {
    const { window, gBrowser, bar } = this;
    return bar.urlbar.hasAttribute("persistsearchterms") ? (window.gURLBar.getBrowserState(gBrowser.selectedBrowser).persist ?? null) : null;
  }

  get isNamed() {
    return Services.prefs.getBoolPref(FLAG, false);
  }

  /* Returns the words of the search, or null for all other pages. */
  update() {
    const { search, isNamed, bar } = this;
    if (search?.searchTerms) {
      bar.urlbar.setAttribute("ct-search", isNamed ? "engine" : "");
      this.name.textContent = search.originalEngineName ?? "";
      return search.searchTerms;
    }
    bar.urlbar.removeAttribute("ct-search");
    return null;
  }

  press(event) {
    const part = event.button == 0 && event.target.closest?.("#ct-engine, #ct-engine-close");
    if (!part) {
      return;
    }
    event.preventDefault();
    event.stopImmediatePropagation();
    if (part == this.close) {
      this.window.gURLBar.handleRevert();
    } else {
      this.open();
    }
  }

  async open() {
    const { document, button } = this;
    const { SearchService } = ChromeUtils.importESModule("moz-src:///toolkit/components/search/SearchService.sys.mjs");
    const { search } = this;
    const engines = await SearchService.getVisibleEngines();
    const icons = await Promise.all(engines.map(engine => engine.getIconURL(16)));
    if (!this.menu) {
      this.menu = document.createXULElement("menupopup");
      this.menu.id = "ct-engines-menu";
      document.getElementById("mainPopupSet").append(this.menu);
    }
    this.menu.replaceChildren(
      ...engines.map((engine, i) => {
        const item = document.createXULElement("menuitem");
        item.className = "menuitem-iconic";
        item.setAttribute("label", engine.name);
        item.setAttribute("type", "radio");
        item.setAttribute("image", icons[i] || MAGNIFIER);
        item.toggleAttribute("checked", engine.name == search.originalEngineName);
        item.addEventListener("command", event => this.repeat(engine, search.searchTerms, event));
        return item;
      })
    );
    this.menu.openPopup(button, "after_start", -4, 8, false, false);
  }

  /* The same search with another engine, with the usual keys for a new tab or window. */
  repeat(engine, words, event) {
    const { uri, postData } = engine.getSubmission(words);
    const { BrowserUtils } = ChromeUtils.importESModule("resource://gre/modules/BrowserUtils.sys.mjs");
    this.window.openTrustedLinkIn(uri.spec, BrowserUtils.whereToOpenLink(event), { postData });
  }
}
