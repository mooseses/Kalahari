/* The page menu of Safari.
 *
 * At rest, the address field contains the reload button, the sound button if the page plays
 * something, and one button for everything else. Its menu begins with whatever Firefox and the
 * extensions offer for this page: the reader, translations, pictures in pictures, and so on.
 * Their buttons remain in the field, invisible and in the place of this button, because the
 * panels of Firefox open next to them.
 */

import { PanelShape } from "chrome://kalahari/content/panel-shape.sys.mjs";

const FLAG = "kalahari.menu.safari";
const ICONS = "chrome://kalahari/content/icons/";

// The entries of Safari's menu, in percent.
const LEVELS = [50, 75, 85, 100, 115, 125, 150, 175, 200, 250, 300];

// Geometry of the panel in px: its width, the height of the arrow, and the distance between the
// tab and the tip of this arrow.
const PANEL = { width: 265, arrow: 10.8, gap: 3 };

// Names and icons for the buttons of Firefox. "on" is the attribute of a button that is active.
const KNOWN = {
  "reader-mode-button": { icon: "reader", name: "Show Reader", on: "readeractive", active: "Hide Reader" },
  "translations-button": { icon: "translate", name: "Translate Page…" },
  "picture-in-picture-button": { icon: "picture", name: "Enter Picture in Picture", on: "pipactive", active: "Exit Picture in Picture" },
};

export class PageMenu {
  constructor(bar) {
    this.bar = bar;
    this.window = bar.window;
    this.document = bar.document;
    this.button = this.document.getElementById("trust-icon-container");
    this.actions = this.document.getElementById("page-action-buttons");
    if (!this.button || !this.actions) {
      return;
    }
    const update = () => this.update();
    Services.prefs.addObserver(FLAG, update);
    this.window.addEventListener("unload", () => Services.prefs.removeObserver(FLAG, update), { once: true });
    update();

    // The button is the one of Firefox for the security of the page, which opens its own panel.
    const open = event => {
      const isKey = event.type == "keypress";
      if (!this.enabled || !this.isOnPage || !event.target.closest?.("#trust-icon-container") || (isKey ? !/^(Enter| )$/.test(event.key) : event.button)) {
        return;
      }
      event.preventDefault();
      event.stopImmediatePropagation();
      this.toggle(isKey);
    };
    this.window.addEventListener("click", open, true);
    this.window.addEventListener("keypress", open, true);
  }

  update() {
    this.bar.root.toggleAttribute("ct-page-menu", !!this.button && this.enabled);
  }

  get enabled() {
    return Services.prefs.getBoolPref(FLAG, true) && this.bar.isCompact;
  }

  get isOnPage() {
    const { urlbar } = this.bar;
    const isPage = urlbar.getAttribute("pageproxystate") == "valid" || urlbar.hasAttribute("persistsearchterms");
    return isPage && urlbar.getAttribute("ct-domain") == "";
  }

  toggle(byKey) {
    // The click that closes a panel also arrives at the button below.
    if (this.panel?.state == "open" || Date.now() - this.closed < 150) {
      this.panel.hidePopup();
      return;
    }
    this.build();
    this.fill();
    const { button, panel } = this;
    // The arrow points to the middle of the button.
    const { height } = button.getBoundingClientRect();
    const { bottom } = this.bar.tabs.selectedItem.getBoundingClientRect();
    const below = bottom - (button.getBoundingClientRect().top + height) + PANEL.gap;
    this.byKey = byKey;
    panel.openPopup(button, "bottomcenter topleft", -PANEL.width / 2, below, false, false);
  }

  build() {
    if (this.panel) {
      return;
    }
    const { document } = this;
    const panel = document.createXULElement("panel");
    panel.id = "ct-page-panel";
    for (const [name, value] of Object.entries({ type: "arrow", role: "menu", noautofocus: "true", consumeoutsideclicks: "true", nonnativepopover: "true" })) {
      panel.setAttribute(name, value);
    }
    this.list = document.createElementNS("http://www.w3.org/1999/xhtml", "div");
    this.list.id = "ct-page-list";
    panel.append(this.list);
    this.shape = new PanelShape(this.window, panel, this.list, PANEL);
    this.levels = document.createXULElement("menupopup");
    this.levels.id = "ct-page-levels";
    document.getElementById("mainPopupSet").append(panel, this.levels);

    panel.addEventListener("popupshowing", event => event.target == panel && this.button.setAttribute("open", "true"));
    panel.addEventListener("popupshown", event => {
      if (event.target == panel) {
        this.shape.update(this.button);
        this.byKey && this.rows[0]?.focus();
      }
    });
    panel.addEventListener("popuphidden", event => {
      if (event.target == panel) {
        this.closed = Date.now();
        this.button.removeAttribute("open");
        this.list.replaceChildren();
      }
    });
    panel.addEventListener("keydown", event => {
      const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
      if (step) {
        const { rows } = this;
        const now = rows.indexOf(document.activeElement);
        rows[(now + (now < 0 && step < 0 ? 0 : step) + rows.length) % rows.length].focus();
        event.preventDefault();
      }
    });
    // As in every menu, the entry below the pointer is the selected one.
    panel.addEventListener("mouseover", event => event.target.closest?.(".ct-page-row")?.focus({ preventScroll: true }));
    this.panel = panel;
  }

  get rows() {
    return [...this.list.querySelectorAll(".ct-page-row")];
  }

  /* ---- Entries ----------------------------------------------------------- */

  fill() {
    const { window, document } = this;
    const own = this.offers();
    const line = () => {
      const node = document.createElementNS("http://www.w3.org/1999/xhtml", "div");
      node.className = "ct-page-line";
      return node;
    };
    // The reader has a section of its own at the top.
    const reader = own.filter(row => row.dataset.icon == "reader");
    const others = own.filter(row => !reader.includes(row));
    const zoom = this.row({ icon: "zoom", name: this.name("Zoom", "viewFullZoomMenu") }, () => this.openLevels(zoom));
    zoom.dataset.stays = "true";
    const value = document.createElementNS("http://www.w3.org/1999/xhtml", "span");
    value.className = "ct-page-value";
    value.textContent = `${Math.round(window.ZoomManager.zoom * 100)}%`;
    zoom.append(value);
    zoom.setAttribute("aria-haspopup", "menu");
    this.list.replaceChildren(
      ...reader,
      ...(reader.length ? [line()] : []),
      ...others,
      ...(others.length ? [line()] : []),
      zoom,
      this.row({ icon: "find", name: this.name("Find on Page…", "menu_find") }, () => document.getElementById("cmd_find").doCommand()),
      this.row({ icon: "website-settings", name: this.name("Website Settings…", null, this.button) }, event => window.gTrustPanelHandler.showPopup({ event, reason: "shieldButtonClicked" }))
    );
  }

  /* What Firefox and the extensions offer for this page at the moment. */
  offers() {
    const { window, document } = this;
    const isOffered = node => node.matches(".urlbar-page-action:not([hidden], [disabled], #pageActionButton, #star-button-box)");
    const buttons = [...this.actions.children].filter(isOffered);
    const rows = buttons.map(button => {
      const known = KNOWN[button.id];
      const isActive = known?.on && button.hasAttribute(known.on);
      const label = button.getAttribute("aria-label") || button.getAttribute("tooltiptext") || button.getAttribute("label") || "";
      const name = known && this.isEnglish ? (isActive ? known.active : known.name) : label.replace(/ \([^()]*\)$/, "");
      return this.row({ icon: known?.icon, image: known ? null : this.imageOf(button), name }, () => button.click());
    });
    const address = document.getElementById("urlbar-revert-button");
    if (address && this.bar.urlbar.hasAttribute("ct-search")) {
      const show = () => {
        window.gURLBar.handleRevert();
        window.gURLBar.select();
      };
      rows.unshift(this.row({ icon: "address", name: this.name("Show Address", null, address) }, show));
    }
    const star = document.getElementById("star-button-box");
    if (star && !star.hidden) {
      const isStarred = star.firstElementChild.hasAttribute("starred");
      const { label = "" } = document.getElementById("menu_bookmarkThisPage") ?? {};
      const name = this.isEnglish ? (isStarred ? "Edit Bookmark…" : "Add Bookmark…") : label;
      rows.push(this.row({ icon: "bookmark", name }, () => window.PlacesCommandHook.bookmarkPage()));
    }
    return rows;
  }

  get isEnglish() {
    return Services.locale.appLocaleAsBCP47.startsWith("en");
  }

  /* The words of Safari, or those of Firefox in all other languages. */
  name(english, id, button) {
    const label = button ? button.getAttribute("tooltiptext") || button.getAttribute("aria-label") : this.document.getElementById(id)?.getAttribute("label");
    return this.isEnglish || !label ? english : label;
  }

  imageOf(button) {
    const node = button.querySelector(".urlbar-icon, image, img") ?? button;
    const style = this.window.getComputedStyle(node);
    return node.getAttribute("src") || /url\("(.*)"\)/.exec(`${style.listStyleImage} ${style.backgroundImage} ${style.content}`)?.[1];
  }

  row({ icon, image, name }, action) {
    const html = tag => this.document.createElementNS("http://www.w3.org/1999/xhtml", tag);
    const row = html("button");
    row.className = "ct-page-row";
    row.dataset.icon = icon || "";
    row.setAttribute("role", "menuitem");
    const picture = html("img");
    picture.alt = "";
    picture.src = image || `${ICONS}${icon || "page-menu"}.svg`;
    const label = html("span");
    label.className = "ct-page-name";
    label.textContent = name;
    row.append(picture, label);
    row.addEventListener("click", event => {
      if (!row.dataset.stays) {
        this.panel.hidePopup();
      }
      // The panel has to be gone before another one opens.
      this.window.setTimeout(() => action(event), row.dataset.stays ? 0 : 30);
    });
    return row;
  }

  openLevels(row) {
    const { window, document, levels } = this;
    const now = Math.round(window.ZoomManager.zoom * 100);
    const all = [...new Set([...LEVELS, now])].sort((one, other) => one - other);
    levels.replaceChildren(
      ...all.map(level => {
        const item = document.createXULElement("menuitem");
        item.setAttribute("type", "radio");
        item.setAttribute("label", `${level}%`);
        item.toggleAttribute("checked", level == now);
        item.addEventListener("command", () => {
          window.FullZoom.setZoom(level / 100);
          row.lastElementChild.textContent = `${level}%`;
        });
        return item;
      })
    );
    levels.openPopup(row.lastElementChild, "after_end", 0, 2, false, false);
  }
}
