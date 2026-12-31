/* The tab layouts of Safari: Compact, Separate and Vertical.
 *
 * For "Vertical", Firefox has a sidebar of its own, which the add-on uses. Its switch in the
 * settings of Firefox and the setting of the add-on follow each other. In addition, the menu
 * "View" offers the layouts, as in Safari. */

import { CustomizableUI } from "moz-src:///browser/components/customizableui/CustomizableUI.sys.mjs";

export const LAYOUT = "kalahari.layout";
export const VERTICAL = "sidebar.verticalTabs";
const REVAMP = "sidebar.revamp";
export const BUTTON = "sidebar-button";
// What the sidebar was like before the add-on has switched it on. Exists only until then.
const PREVIOUS = "kalahari.layout.previous";

const LAYOUTS = [
  ["compact", "Compact"],
  ["separate", "Separate"],
  ["vertical", "Vertical"],
];

const { prefs } = Services;
const isVertical = () => prefs.getBoolPref(VERTICAL, false);

/* The setting of the add-on has changed. */
function follow() {
  const wanted = prefs.getStringPref(LAYOUT, "compact") == "vertical";
  if (wanted && !isVertical()) {
    const previous = {
      revamp: prefs.getBoolPref(REVAMP, false),
      button: !!CustomizableUI.getPlacementOfWidget(BUTTON),
      isVisible: !!Services.wm.getMostRecentWindow("navigator:browser")?.SidebarController?._state?.launcherVisible,
    };
    prefs.setStringPref(PREVIOUS, JSON.stringify(previous));
    prefs.setBoolPref(VERTICAL, true); // brings the new sidebar and its button with it
    // As in Safari, the tabs begin as a narrow column of icons. The button of the sidebar and
    // its edge make it wider.
    isVertical() && setSidebars(state => (state.launcherExpanded = false));
  } else if (!wanted && isVertical()) {
    prefs.setBoolPref(VERTICAL, false);
    restore();
  }
}

/* Firefox keeps the new sidebar and its button after the end of the vertical tabs. They only
 * stay if they were there before. */
function restore() {
  if (!prefs.prefHasUserValue(PREVIOUS)) {
    return;
  }
  const { revamp, button, isVisible } = JSON.parse(prefs.getStringPref(PREVIOUS));
  prefs.clearUserPref(PREVIOUS);
  revamp ? setSidebars(state => show(state, isVisible)) : prefs.clearUserPref(REVAMP);
  button || CustomizableUI.removeWidgetFromArea(BUTTON);
}

/* Later versions of Firefox keep the choice of the user apart from what is visible. */
function show(state, isVisible) {
  state["userLauncherVisible" in state ? "userLauncherVisible" : "launcherVisible"] = isVisible;
}

/* Changes the state of the sidebar in every window, as soon as Firefox has finished its own
 * changes there. */
function setSidebars(change) {
  for (const window of Services.wm.getEnumerator("navigator:browser")) {
    window.setTimeout(() => {
      const state = window.SidebarController?._state;
      state && change(state);
    }, 0);
  }
}

/* The setting of Firefox has changed. */
function adopt() {
  const known = prefs.getStringPref(LAYOUT, "compact") == "vertical";
  if (isVertical() && !known) {
    prefs.setStringPref(LAYOUT, "vertical");
  } else if (!isVertical() && known) {
    prefs.clearUserPref(LAYOUT);
    // The other listeners of this setting have to hear of the change first.
    Services.tm.dispatchToMainThread(() => isVertical() || restore());
  }
}

export const Layout = {
  start() {
    // The setting of the add-on has the say if it exists.
    prefs.prefHasUserValue(LAYOUT) ? follow() : adopt();
    prefs.addObserver(LAYOUT, follow);
    prefs.addObserver(VERTICAL, adopt);
  },

  /* Without the add-on, the tabs return to where they were before. */
  stop() {
    prefs.removeObserver(LAYOUT, follow);
    prefs.removeObserver(VERTICAL, adopt);
    if (prefs.prefHasUserValue(PREVIOUS)) {
      prefs.clearUserPref(VERTICAL);
      restore();
    }
  },

  /* The menu "View > Tab Layout" of a window. */
  addMenu(document) {
    const popup = document.getElementById("menu_viewPopup");
    if (!popup) {
      return;
    }
    const menu = document.createXULElement("menu");
    menu.id = "ct-layout-menu";
    menu.setAttribute("label", "Tab Layout");
    const list = document.createXULElement("menupopup");
    for (const [value, label] of LAYOUTS) {
      const item = document.createXULElement("menuitem");
      for (const [name, content] of Object.entries({ type: "radio", name: "ct-layout", value, label })) {
        item.setAttribute(name, content);
      }
      list.append(item);
    }
    const mark = () => {
      const now = isVertical() ? "vertical" : prefs.getStringPref(LAYOUT, "compact");
      const known = LAYOUTS.some(([value]) => value == now) ? now : "compact";
      for (const item of list.children) {
        item.toggleAttribute("checked", item.getAttribute("value") == known);
      }
    };
    list.addEventListener("command", ({ target }) => prefs.setStringPref(LAYOUT, target.getAttribute("value")));
    popup.addEventListener("popupshowing", mark);
    mark();
    menu.append(list);
    const toolbars = document.getElementById("viewToolbarsMenu");
    toolbars ? toolbars.after(menu) : popup.prepend(menu);
  },
};
