/* All flags with their standard values. This makes them appear in about:config, where each of
 * them can be changed. */
import { STYLE } from "chrome://kalahari/content/style.sys.mjs";

const FLAGS = {
  "kalahari.drag.safari": true,
  "kalahari.glass.always": false,
  "kalahari.groups.safari": true,
  "kalahari.icons": true,
  "kalahari.menu.safari": true,
  "kalahari.native.layers": true,
  "kalahari.private.safari": true,
  "kalahari.scroll.safari": true,
  "kalahari.search.engine": false,
  "kalahari.star.always": false,
  "kalahari.swipe.safari": true,
  "kalahari.toolbar.safari": true,
};

/* Settings of Firefox that belong to Safari's behavior. Each group has a flag of its own.
 * The previous values are kept and return as soon as the flag is switched off or the
 * add-on is removed. */

const GROUPS = [
  /* Scrolling. The values follow from the source code of WebKit:
   *   - Movements on a trackpad take effect without any delay or enlargement.
   *   - A press on an arrow key moves the page by about 51 px within 200 ms.
   *   - The space bar and Page Down reach their target within 200 ms.
   * null stands for the standard of Firefox. The switch for smooth scrolling in the settings of
   * Firefox is left alone. */
  {
    flag: "kalahari.scroll.safari",
    previous: "kalahari.scroll.previous",
    values: {
      "general.smoothScroll.lines.durationMinMS": 200,
      "general.smoothScroll.lines.durationMaxMS": 200,
      "general.smoothScroll.pages.durationMinMS": 200,
      "general.smoothScroll.pages.durationMaxMS": 200,
      "general.smoothScroll.currentVelocityWeighting": null,
      "general.smoothScroll.stopDecelerationWeighting": null,
      "general.smoothScroll.msdPhysics.enabled": false,
      "mousewheel.default.delta_multiplier_x": null,
      "mousewheel.default.delta_multiplier_y": null,
      "mousewheel.default.delta_multiplier_z": null,
      "toolkit.scrollbox.verticalScrollDistance": null,
    },
  },

  /* Private windows are light or dark like all others. Only their address field is always
   * dark, which the stylesheet takes care of. */
  {
    flag: "kalahari.private.safari",
    previous: "kalahari.private.previous",
    values: { "browser.theme.dark-private-windows": false },
  },

  /* The add-on drags tabs by itself. With tab groups, split views, several selected tabs or
   * vertical tabs, Firefox does it. Here as well, a neighbor moves when the dragged tab has
   * almost reached its far end, one tab on top of another does not start a group, and a tab that
   * is pulled beyond the start of the strip is pinned at once. Before version 0.1.7, user.js
   * contained the same values, which therefore do not count as a choice of the user. */
  {
    flag: "kalahari.drag.safari",
    previous: "kalahari.drag.previous",
    wasInFile: true,
    values: {
      "browser.tabs.dragDrop.moveOverThresholdPercent": 85,
      "browser.tabs.dragDrop.createGroup.enabled": false,
      "browser.tabs.dragDrop.pinInteractionCue.delayMS": 0,
    },
  },
];

const { prefs } = Services;

function read(name) {
  if (!prefs.prefHasUserValue(name)) {
    return null;
  }
  switch (prefs.getPrefType(name)) {
    case prefs.PREF_BOOL:
      return prefs.getBoolPref(name);
    case prefs.PREF_INT:
      return prefs.getIntPref(name);
    default:
      return prefs.getStringPref(name);
  }
}

function write(name, value) {
  if (value === null) {
    prefs.clearUserPref(name);
  } else if (typeof value == "boolean") {
    prefs.setBoolPref(name, value);
  } else if (typeof value == "number") {
    prefs.setIntPref(name, value);
  } else {
    prefs.setStringPref(name, value);
  }
}

function previous(group) {
  try {
    return JSON.parse(prefs.getStringPref(group.previous, "null"));
  } catch {
    return null;
  }
}

/* A file such as user.js can bring back other values at every start. These belong to the
 * user as well and therefore replace the ones that were kept before. */
function apply(group) {
  const kept = previous(group) || {};
  for (const [name, value] of Object.entries(group.values)) {
    const current = read(name);
    if (!(name in kept) || (current !== value && current !== null)) {
      kept[name] = group.wasInFile && current === value ? null : current;
    }
    write(name, value);
  }
  prefs.setStringPref(group.previous, JSON.stringify(kept));
}

function restore(group) {
  for (const [name, value] of Object.entries(previous(group) || {})) {
    if (name in group.values) {
      write(name, value);
    }
  }
  prefs.clearUserPref(group.previous);
}

function update(subject, topic, flag) {
  for (const group of GROUPS) {
    if (!flag || flag == group.flag) {
      prefs.getBoolPref(group.flag, true) ? apply(group) : restore(group);
    }
  }
}

export const Settings = {
  start() {
    const defaults = prefs.getDefaultBranch("");
    for (const [name, value] of Object.entries(FLAGS)) {
      defaults.setBoolPref(name, value);
    }
    defaults.setStringPref(STYLE, ""); // without a value, the system decides
    for (const { flag } of GROUPS) {
      prefs.addObserver(flag, update);
    }
    update();
  },

  stop() {
    for (const group of GROUPS) {
      prefs.removeObserver(group.flag, update);
      restore(group);
    }
  },
};
