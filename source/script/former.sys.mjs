/* Before version 0.1.10, the add-on was called Compact Tabs and had another ID. This part moves its
 * settings to the new name. */

import { AddonManager } from "resource://gre/modules/AddonManager.sys.mjs";

const ID = "compact-tabs@local";
const FORMER = "compacttabs.";
const PRESENT = "kalahari.";

const { prefs } = Services;

const TYPES = {
  [prefs.PREF_BOOL]: "BoolPref",
  [prefs.PREF_INT]: "IntPref",
  [prefs.PREF_STRING]: "StringPref",
};

function moveSettings() {
  for (const name of prefs.getChildList(FORMER)) {
    if (prefs.prefHasUserValue(name)) {
      const target = PRESENT + name.slice(FORMER.length);
      const type = TYPES[prefs.getPrefType(name)];
      if (!prefs.prefHasUserValue(target)) {
        prefs["set" + type](target, prefs["get" + type](name));
      }
      prefs.clearUserPref(name);
    }
  }
}

/* Returns whether the add-on can start. While the former one is running, it has the windows and has
 * to leave first. Everything is in place after a restart of Firefox. */
export function replaceFormer() {
  if (!WebExtensionPolicy.getByID(ID)) {
    moveSettings();
    return true;
  }
  AddonManager.getAddonByID(ID)
    .then(addon => addon?.uninstall())
    .then(() => console.warn("Kalahari: has replaced Compact Tabs and starts together with Firefox the next time."))
    .catch(error => console.error("Kalahari:", error));
  return false;
}
