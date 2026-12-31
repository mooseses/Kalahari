// Kalahari: settings of the add-on. Add these lines to user.js in the profile folder of Firefox ESR
// or Firefox Developer Edition. Firefox reads them at every start.

// Allows add-ons without a signature by Mozilla, such as kalahari.xpi.
user_pref("xpinstall.signatures.required", false);
user_pref("extensions.experiments.enabled", true);

// The complete address appears as soon as the address bar is selected.
user_pref("browser.urlbar.untrimOnUserInteraction.featureGate", true);
