/* Tab groups as in Safari.
 *
 * The strip only contains the tabs of one group, or all tabs without a group. A button at the
 * left changes between them. The groups are those of Firefox, which continues to save and restore
 * them, and which knows all tabs elsewhere as hidden ones. Pinned tabs belong to all groups.
 * Private windows have no such button, and leave groups to Firefox.
 */

const FLAG = "kalahari.groups.safari";
const SOURCE = "kalahari"; // Firefox keeps the name of whoever has hidden a tab

export class TabGroups {
  constructor(bar) {
    this.bar = bar;
    this.window = bar.window;
    this.document = bar.document;
    this.gBrowser = bar.gBrowser;
    this.tabs = bar.tabs;
    this.current = null; // the group in the strip, or null for the tabs without a group
    this.isPrivate = bar.root.hasAttribute("privatebrowsingmode");
    this.addButton();

    const update = () => this.update();
    for (const type of ["TabSelect", "TabGrouped", "TabUngrouped", "TabGroupCreate", "TabGroupRemoved", "TabGroupUpdate", "TabPinned", "TabUnpinned", "TabShow"]) {
      this.window.addEventListener(type, () => this.updateSoon());
    }
    this.window.addEventListener("TabOpen", event => this.adopt(event.target));
    // Firefox does not count hidden tabs. It would close the window together with the tabs of the
    // other groups, and it decides this before any event. A tab leaves in one of three ways: it is
    // closed, it moves to a new window, or another window takes it over.
    const { gBrowser } = this;
    const { removeTab, replaceTabWithWindow, swapBrowsersAndCloseOther } = gBrowser;
    gBrowser.removeTab = (tab, ...args) => {
      this.keepOpen(tab);
      return removeTab.call(gBrowser, tab, ...args);
    };
    gBrowser.replaceTabWithWindow = (tab, ...args) => {
      this.keepOpen(tab);
      return replaceTabWithWindow.call(gBrowser, tab, ...args);
    };
    gBrowser.swapBrowsersAndCloseOther = (tab, other, ...args) => {
      other.documentGlobal.Kalahari?.groups.keepOpen(other);
      return swapBrowsersAndCloseOther.call(gBrowser, tab, other, ...args);
    };
    // A group that disappears as a whole gives way to the tabs without a group.
    this.window.addEventListener("TabGroupRemoveRequested", ({ target }) => this.enabled && target == this.current && this.show(null), true);
    this.window.addEventListener("SSWindowRestored", update);
    Services.prefs.addObserver(FLAG, update);
    this.window.addEventListener("unload", () => Services.prefs.removeObserver(FLAG, update), { once: true });

    // Firefox asks for the name of a new group next to its label, which is not visible here.
    const { panel } = this.gBrowser.tabGroupMenu;
    panel?.addEventListener("popupshowing", event => {
      if (this.enabled && event.target == panel) {
        this.window.requestAnimationFrame(() => panel.moveToAnchor(this.button, "bottomleft topleft", 0, 4));
      }
    });
    this.update();
  }

  get enabled() {
    return !this.isReleased && !this.isPrivate && Services.prefs.getBoolPref(FLAG, true) && !this.bar.isVertical;
  }

  get groups() {
    return this.gBrowser.tabGroups;
  }

  /* All tabs of a group, or those without a group. */
  tabsOf(group) {
    return this.gBrowser.openTabs.filter(tab => !tab.pinned && !tab.closing && (tab.group ?? null) == group);
  }

  updateSoon() {
    if (!this.isQueued) {
      this.isQueued = true;
      this.window.queueMicrotask(() => {
        this.isQueued = false;
        this.update();
      });
    }
  }

  /* The strip follows the selected tab. A pinned one leaves it as it is. */
  update() {
    const { gBrowser, enabled, bar } = this;
    if (this.isUpdating) {
      return;
    }
    this.isUpdating = true;
    try {
      const { selectedTab } = gBrowser;
      if (!selectedTab.pinned) {
        this.current = selectedTab.group ?? null;
      } else if (this.current && !this.current.isConnected) {
        this.current = null;
      }
      const isDivided = enabled && this.groups.length > 0;
      bar.root.toggleAttribute("ct-groups", enabled);
      for (const group of this.groups) {
        group.toggleAttribute("ct-flat", isDivided);
        if (isDivided && group.collapsed) {
          group.collapsed = false;
        }
      }
      for (const tab of gBrowser.tabs) {
        const isElsewhere = isDivided && !tab.pinned && (tab.group ?? null) != this.current;
        if (isElsewhere && !tab.hidden) {
          gBrowser.hideTab(tab, SOURCE);
          tab.toggleAttribute("ct-other", tab.hidden);
        } else if (!isElsewhere) {
          this.isOurs(tab) && gBrowser.showTab(tab);
          // Firefox shows a tab by itself as soon as it is selected.
          tab.removeAttribute("ct-other");
        }
      }
      bar.countTabs();
      this.updateButton();
    } finally {
      this.isUpdating = false;
    }
  }

  /* Also after a restart, when Firefox has restored the tabs as hidden ones. */
  isOurs(tab) {
    return tab.hidden && (tab.hasAttribute("ct-other") || this.window.SessionStore.getCustomTabValue(tab, "hiddenBy") == SOURCE);
  }

  /* A new tab belongs to the group in the strip. */
  adopt(tab) {
    const group = this.current;
    const isRestoring = this.window.__SS_restoring || tab.hasAttribute("pending");
    if (!this.enabled || !group?.isConnected || tab.pinned || tab.group || isRestoring) {
      return;
    }
    this.window.queueMicrotask(() => {
      if (tab.isConnected && !tab.group && !tab.pinned && group.isConnected) {
        group.addTabs([tab]);
      }
    });
  }

  /* After its last tab, a group shows an empty one. */
  keepOpen(tab) {
    const { gBrowser } = this;
    const group = tab.group ?? null;
    if (!this.enabled || !this.groups.length || !tab.selected || tab.pinned || tab.closing || this.tabsOf(group).some(other => other != tab)) {
      return;
    }
    const next = gBrowser.addTrustedTab(this.window.BROWSER_NEW_TAB_URL, { skipAnimation: true, ...(group ? { tabGroup: group } : {}) });
    if (group && next.group != group) {
      group.addTabs([next]);
    }
    gBrowser.selectedTab = next;
  }

  /* Changes to a group, or to the tabs without one: to the tab that was used last. */
  show(group) {
    const { gBrowser } = this;
    const [last] = this.tabsOf(group).sort((one, other) => other.lastAccessed - one.lastAccessed);
    this.current = group;
    gBrowser.selectedTab = last ?? gBrowser.addTrustedTab(this.window.BROWSER_NEW_TAB_URL, { skipAnimation: true });
    this.update();
  }

  /* The next or the previous one, in the order of the menu. */
  step(by) {
    const all = [null, ...this.groups];
    this.show(all[(all.indexOf(this.current) + by + all.length) % all.length]);
  }

  /* An empty group, or one from tabs. Firefox asks for its name. */
  create(tabs) {
    const { gBrowser } = this;
    const isEmpty = !tabs;
    const members = tabs ?? [gBrowser.addTrustedTab(this.window.BROWSER_NEW_TAB_URL, { skipAnimation: true })];
    this.current = null;
    const group = gBrowser.addTabGroup(members, { label: "", isUserTriggered: false });
    if (isEmpty) {
      gBrowser.selectedTab = members[0];
    }
    this.update();
    this.window.setTimeout(() => gBrowser.tabGroupMenu.openCreateModal(group), 50);
    return group;
  }

  nameOf(group) {
    return group.label || "Untitled";
  }

  /* ---- Button ------------------------------------------------------------ */

  addButton() {
    const { document } = this;
    const button = document.createXULElement("toolbarbutton");
    button.id = "ct-groups-button";
    button.className = "toolbarbutton-1 chromeclass-toolbar-additional";
    button.setAttribute("type", "menu");
    button.setAttribute("skipintoolbarset", "true");
    button.setAttribute("overflows", "false");
    const popup = document.createXULElement("menupopup");
    popup.id = "ct-groups-menu";
    popup.addEventListener("popupshowing", event => event.target == popup && this.fill(popup));
    button.append(popup);
    this.button = button;
    this.toolbar = document.getElementById("nav-bar-customization-target");
    this.placeButton();
    new this.window.MutationObserver(() => this.placeButton()).observe(this.toolbar, { childList: true });
  }

  /* It is the first button, or the second one after the button of the sidebar, as in Safari. */
  placeButton() {
    const { button, toolbar } = this;
    if (this.isReleased || !this.bar.enabled) {
      return;
    }
    const first = toolbar.querySelector(":scope > :not(#ct-groups-button)");
    const before = first?.id == "sidebar-button" ? first : null;
    if (button.parentNode != toolbar || button.previousElementSibling != before) {
      before ? before.after(button) : toolbar.prepend(button);
    }
  }

  updateButton() {
    const { button, current } = this;
    button.hidden = !this.enabled;
    button.toggleAttribute("ct-named", !!current);
    const name = current ? this.nameOf(current) : "";
    if (button.getAttribute("label") != name) {
      button.setAttribute("label", name);
      button.setAttribute("aria-label", name || "Tab Groups");
      button.setAttribute("tooltiptext", "Tab Groups");
    }
  }

  fill(popup) {
    const { document, gBrowser, current } = this;
    const count = number => (number == 1 ? "1 Tab" : `${number} Tabs`);
    const item = (label, action, { checked = null } = {}) => {
      const entry = document.createXULElement("menuitem");
      entry.setAttribute("label", label);
      if (checked !== null) {
        entry.setAttribute("type", "radio");
        entry.toggleAttribute("checked", checked);
      }
      entry.addEventListener("command", action);
      return entry;
    };
    const line = () => document.createXULElement("menuseparator");
    const { groups } = this;
    const here = this.tabsOf(current);
    popup.replaceChildren(
      item(count(this.tabsOf(null).length), () => this.show(null), { checked: !current }),
      ...(groups.length ? [line()] : []),
      ...groups.map(group => item(this.nameOf(group), () => this.show(group), { checked: group == current })),
      line(),
      item("New Empty Tab Group", () => this.create()),
      item(`New Tab Group with ${count(here.length)}`, () => this.create(here)),
      ...(current ? [line(), item("Rename…", () => gBrowser.tabGroupMenu.openEditModal(current)), item("Delete Tab Group…", () => this.remove(current))] : [])
    );
  }

  /* Safari asks first, since all tabs of the group close. */
  remove(group) {
    const { window, gBrowser } = this;
    const text = `Are you sure you want to delete the tab group “${this.nameOf(group)}”? All of its tabs will be closed.`;
    const { prompt } = Services;
    const flags = prompt.BUTTON_POS_0 * prompt.BUTTON_TITLE_IS_STRING + prompt.BUTTON_POS_1 * prompt.BUTTON_TITLE_CANCEL;
    if (prompt.confirmEx(window, "Delete Tab Group", text, flags, "Delete", null, null, null, {}) == 0) {
      this.show(null);
      gBrowser.removeTabGroup(group, { isUserTriggered: true });
    }
  }

  /* When the add-on ends, all tabs are visible again. */
  release() {
    this.isReleased = true;
    this.update();
    this.button.remove();
  }
}
