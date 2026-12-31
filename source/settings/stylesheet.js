// Kalahari: settings of the stylesheet. Add these lines to user.js in the profile folder.
// Firefox reads them at every start.

// Allows userChrome.css.
user_pref("toolkit.legacyUserProfileCustomizations.stylesheets", true);

// Safari's icons for the sidebar, back, forward, new tab and all tabs, from the folder "icons" next
// to userChrome.css. The second line allows icons from files to take the color of the bar.
user_pref("kalahari.icons", true);
user_pref("svg.context-properties.content.enabled", true);

// Tab layout: Compact is the default. For Separate, remove the slashes in front of the first
// line below. For Vertical, remove the slashes in front of the second and the third line.
// user_pref("kalahari.layout", "separate");
// user_pref("sidebar.revamp", true);
// user_pref("sidebar.verticalTabs", true);

// Style: glass on macOS, flat on all other systems. For another choice, remove the slashes in
// front of one of these lines.
// user_pref("kalahari.style", "glass");
// user_pref("kalahari.style", "flat");

// The column of the vertical tabs changes between wide and narrow at once.
user_pref("sidebar.animation.enabled", false);

// Dragging tabs as in Safari: a neighbor moves when the dragged tab has almost reached its
// far end, and one tab on top of another does not start a group. With a higher value, Firefox
// ignores a quick movement to the first place next to pinned tabs. In the Separate layout of
// Safari, a neighbor already moves at half of its width, which corresponds to the value 50.
user_pref("browser.tabs.dragDrop.moveOverThresholdPercent", 85);
user_pref("browser.tabs.dragDrop.createGroup.enabled", false);

// A tab that is pulled beyond the start of the strip is pinned at once, without a delay.
user_pref("browser.tabs.dragDrop.pinInteractionCue.delayMS", 0);

// The bookmark star is only visible on pages with a bookmark, as Safari does not have one. For a
// star on every page, remove the slashes in front of the next line.
// user_pref("kalahari.star.always", true);

// Shorter addresses: "www." is hidden as well, and the complete address appears as soon as
// the address bar is selected.
user_pref("browser.urlbar.trimWww", true);
user_pref("browser.urlbar.untrimOnUserInteraction.featureGate", true);
