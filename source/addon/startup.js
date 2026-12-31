/* Starts together with Firefox. The add-on brings all of its files with it, so nothing
 * has to be added to Firefox itself. */

"use strict";

/* global ExtensionAPI */

const CONTENT = "chrome://kalahari/content/";

// The first version of Firefox that needs nothing in addition to style.css.
const CURRENT = 162;

this.kalahari = class extends ExtensionAPI {
  onStartup() {
    const manager = Cc["@mozilla.org/addons/addon-manager-startup;1"].getService(Ci.amIAddonManagerStartup);
    const manifest = Services.io.newURI("manifest.json", null, this.extension.rootURI);
    this.chrome = manager.registerChrome(manifest, [["content", "kalahari", "chrome/"]]);
    const { replaceFormer } = ChromeUtils.importESModule(CONTENT + "former.sys.mjs");
    this.isRunning = replaceFormer();
    if (this.isRunning) {
      const { start } = ChromeUtils.importESModule(CONTENT + "kalahari.sys.mjs");
      start(parseInt(Services.appinfo.version) < CURRENT ? ["style.css", "esr.css"] : ["style.css"]);
    }
  }

  /* The open windows keep their look until Firefox is started again. */
  onShutdown(isAppShutdown) {
    if (!isAppShutdown) {
      if (this.isRunning) {
        const { stop } = ChromeUtils.importESModule(CONTENT + "kalahari.sys.mjs");
        stop();
      }
      this.chrome.destruct();
    }
  }

  getAPI() {
    return { kalahari: {} };
  }
};
