/* The button for sharing the present page.
 *
 * It opens the panel of macOS, as in Safari. Where this is not possible, the menu of Firefox
 * appears instead, which contains the same services. */

import { ctypes } from "resource://gre/modules/ctypes.sys.mjs";
import { BrowserUtils } from "resource://gre/modules/BrowserUtils.sys.mjs";
import { CustomizableUI } from "moz-src:///browser/components/customizableui/CustomizableUI.sys.mjs";
import { connect, nativeWindow, tryFirst, Id, Rect, Size } from "chrome://kalahari/content/macos.sys.mjs";

const ID = "ct-share-button";
const BOTTOM = 3; // NSRectEdgeMaxY: the lower edge in Firefox's flipped view
const ICON = 64;

const { unsigned_long, void_t } = ctypes;

let picker = null; // stays until the next one, because macOS does not keep it
let isTried = false;

const pageOf = window => BrowserUtils.getShareableURL(window.gBrowser.currentURI);

/* The icon of the page as pixels for macOS, whose colors are multiplied with their alpha. */
async function iconOf(window) {
  const source = window.gBrowser.selectedTab.getAttribute("image");
  if (!source) {
    return null;
  }
  try {
    const image = new window.Image();
    image.src = source;
    await image.decode();
    const canvas = new window.OffscreenCanvas(ICON, ICON);
    const context = canvas.getContext("2d");
    context.drawImage(image, 0, 0, ICON, ICON);
    const picture = context.getImageData(0, 0, ICON, ICON);
    const { data } = picture;
    for (let i = 0; i < data.length; i++) {
      if (i % 4 < 3) {
        data[i] = Math.round((data[i] * data[i | 3]) / 255);
      }
    }
    return picture;
  } catch {
    return null;
  }
}

/* The panel of the system below the button. Returns whether it exists. */
function showPanel(window, button, { url, title, icon }) {
  const mac = connect();
  if (!mac?.has("NSSharingServicePicker")) {
    return false;
  }
  if (!isTried) {
    isTried = true;
    tryFirst();
  }
  return mac.pooled(() => {
    const make = (name, message, types, ...values) => mac.send(mac.send(mac.class(name), "alloc"), message, types, ...values);
    const address = mac.send(mac.class("NSURL"), "URLWithString:", [Id], mac.string(url));
    if (address.isNull()) {
      return false;
    }
    const owned = [];
    let item = address;
    if (mac.has("NSPreviewRepresentingActivityItem")) {
      let image = null;
      if (icon) {
        const pixels = mac.image(icon);
        image = make("NSImage", "initWithCGImage:size:", [Id, Size], pixels, new Size(ICON / 2, ICON / 2));
        mac.releaseImage(pixels);
        owned.push(image);
      }
      item = make("NSPreviewRepresentingActivityItem", "initWithItem:title:image:icon:", [Id, Id, Id, Id], address, mac.string(title), null, image);
      owned.push(item);
    }
    const next = make("NSSharingServicePicker", "initWithItems:", [Id], mac.array([item]));
    picker && mac.send(picker, "release");
    picker = next;
    const view = mac.send(nativeWindow(window), "mainChildView");
    const scale = mac.ask(view, "bounds", Rect).width / window.innerWidth;
    const { x, y, width, height } = button.getBoundingClientRect();
    const place = new Rect(x * scale, y * scale, width * scale, height * scale);
    mac.ask(picker, "showRelativeToRect:ofView:preferredEdge:", void_t, [Rect, Id, unsigned_long], place, view, BOTTOM);
    owned.forEach(object => mac.send(object, "release"));
    return true;
  });
}

/* This module of Firefox has another place since ESR 153. */
function sharingUtils() {
  try {
    return ChromeUtils.importESModule("moz-src:///browser/components/sharing/SharingUtils.sys.mjs").SharingUtils;
  } catch {
    return ChromeUtils.importESModule("resource:///modules/SharingUtils.sys.mjs").SharingUtils;
  }
}

/* The menu of Firefox with the same services. */
function showMenu({ document, gBrowser }, button) {
  const popup = document.createXULElement("menupopup");
  popup.addEventListener("popuphidden", event => event.target == popup && document.defaultView.setTimeout(() => popup.remove(), 0));
  button.append(popup);
  button.contextBrowserToShare = Cu.getWeakReference(gBrowser.selectedBrowser);
  button.browsersToShare = null;
  sharingUtils().populateSharePopup(popup);
  popup.openPopup(button, "after_start");
}

async function share(window, button) {
  const uri = pageOf(window);
  if (!uri) {
    return;
  }
  const page = { url: uri.spec, title: window.gBrowser.selectedTab.label, icon: await iconOf(window) };
  let isShown = false;
  try {
    isShown = showPanel(window, button, page);
  } catch (error) {
    console.error("Kalahari: sharing", error);
  }
  isShown || showMenu(window, button);
}

export const ShareButton = {
  ID,

  start() {
    CustomizableUI.createWidget({
      id: ID,
      label: "Share",
      tooltiptext: "Share this page",
      onCreated: button => this.update(button.ownerDocument.defaultView),
      onCommand: ({ target }) => target.id == ID && share(target.ownerDocument.defaultView, target),
    });
  },

  stop() {
    CustomizableUI.destroyWidget(ID);
  },

  /* The home page and the pages of Firefox itself cannot be shared. */
  update(window) {
    const button = window.document.getElementById(ID);
    button?.toggleAttribute("disabled", !window.gBrowser?.currentURI || !pageOf(window));
  },
};
