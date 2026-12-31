/* The buttons that Safari shows out of the box.
 *
 * As long as nobody has arranged the toolbar, it receives the buttons for the sidebar and for
 * sharing, whereas Firefox View and the account leave it. Both remain available in the menus and
 * under "Customize Toolbar". A toolbar with changes of the user is left alone, and so is every
 * change afterwards. With the flag switched off or without the add-on, the buttons return. */

import { CustomizableUI } from "moz-src:///browser/components/customizableui/CustomizableUI.sys.mjs";
import { AddonManager } from "resource://gre/modules/AddonManager.sys.mjs";
import { ShareButton } from "chrome://kalahari/content/share-button.sys.mjs";

const FLAG = "kalahari.toolbar.safari";
// The buttons that the add-on has added and removed. Exists only while this is the case.
const CHANGES = "kalahari.toolbar.changes";
const ID = "kalahari@local";

const { AREA_NAVBAR, AREA_TABSTRIP } = CustomizableUI;
const { prefs } = Services;

const EXTRA = [
  { id: "sidebar-button", area: AREA_NAVBAR, after: null },
  { id: ShareButton.ID, area: AREA_TABSTRIP, after: "tabbrowser-tabs" },
];
const SUPERFLUOUS = ["firefox-view-button", "fxa-toolbar-menu-button"];

let isLeaving = false;

const isPlaced = id => !!CustomizableUI.getPlacementOfWidget(id);

/* Whether both toolbars contain what Firefox puts there. Buttons of extensions do not count, and
 * neither does anything that cannot be moved. */
function isUntouched() {
  return [AREA_NAVBAR, AREA_TABSTRIP].every(area => {
    const defaults = CustomizableUI.getDefaultPlacementsForArea(area);
    const nameOf = id => id.replace(/^customizableui-special-([a-z]+)\d+$/, "$1");
    const isOwn = id => defaults.includes(id) || (CustomizableUI.isWidgetRemovable(id) && !CustomizableUI.getWidget(id)?.webExtension);
    const present = CustomizableUI.getWidgetIdsInArea(area).filter(id => isOwn(nameOf(id)));
    return present.map(nameOf).join() == defaults.join();
  });
}

function add({ id, area, after }) {
  const position = after ? CustomizableUI.getWidgetIdsInArea(area).indexOf(after) + 1 : 0;
  CustomizableUI.addWidgetToArea(id, area, position);
}

/* Back to the place where Firefox has it: behind the closest neighbor that is still there. */
function bringBack(id) {
  for (const area of [AREA_NAVBAR, AREA_TABSTRIP]) {
    const defaults = CustomizableUI.getDefaultPlacementsForArea(area);
    if (defaults.includes(id)) {
      const present = CustomizableUI.getWidgetIdsInArea(area);
      const neighbor = defaults.slice(0, defaults.indexOf(id)).findLast(other => present.includes(other));
      CustomizableUI.addWidgetToArea(id, area, neighbor ? present.indexOf(neighbor) + 1 : 0);
    }
  }
}

function changes() {
  try {
    return JSON.parse(prefs.getStringPref(CHANGES, "null"));
  } catch {
    return null;
  }
}

function make({ added, removed }) {
  CustomizableUI.beginBatchUpdate();
  try {
    EXTRA.filter(({ id }) => added.includes(id) && !isPlaced(id)).forEach(add);
    removed.filter(isPlaced).forEach(id => CustomizableUI.removeWidgetFromArea(id));
  } finally {
    CustomizableUI.endBatchUpdate();
  }
}

/* Only what is still as the add-on has left it. */
function undo({ added, removed }) {
  CustomizableUI.beginBatchUpdate();
  try {
    added.filter(isPlaced).forEach(id => CustomizableUI.removeWidgetFromArea(id));
    removed.filter(id => !isPlaced(id)).forEach(bringBack);
  } finally {
    CustomizableUI.endBatchUpdate();
  }
}

const listener = {
  onUninstalling: ({ id }) => id == ID && (isLeaving = true),
  onOperationCancelled: ({ id }) => id == ID && (isLeaving = false),
};

function update() {
  const known = changes();
  if (!prefs.getBoolPref(FLAG, true)) {
    known && !known.isPaused && undo(known);
    prefs.clearUserPref(CHANGES);
  } else {
    Toolbar.arrange();
  }
}

export const Toolbar = {
  start() {
    ShareButton.start();
    prefs.addObserver(FLAG, update);
    AddonManager.addAddonListener(listener);
  },

  /* For the first window, because Firefox does not know its toolbars before. */
  arrange() {
    const known = changes();
    if (!prefs.getBoolPref(FLAG, true) || (known && !known.isPaused)) {
      return;
    }
    if (known || (!CustomizableUI.verticalTabsEnabled && isUntouched())) {
      const added = known?.added ?? EXTRA.map(({ id }) => id).filter(id => !isPlaced(id));
      const removed = known?.removed ?? SUPERFLUOUS.filter(isPlaced);
      make({ added, removed });
      prefs.setStringPref(CHANGES, JSON.stringify({ added, removed }));
    }
  },

  /* After an update, the same changes return, even if the user has moved other buttons since. */
  stop() {
    prefs.removeObserver(FLAG, update);
    AddonManager.removeAddonListener(listener);
    const known = changes();
    if (known && !known.isPaused) {
      const added = known.added.filter(isPlaced);
      const removed = known.removed.filter(id => !isPlaced(id));
      undo({ added, removed });
      isLeaving ? prefs.clearUserPref(CHANGES) : prefs.setStringPref(CHANGES, JSON.stringify({ added, removed, isPaused: true }));
    }
    ShareButton.stop();
  },
};
