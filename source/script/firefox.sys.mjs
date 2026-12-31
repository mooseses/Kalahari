/* The modules of Firefox whose address depends on the version. */

function find(name, ...addresses) {
  for (const address of addresses) {
    try {
      return ChromeUtils.importESModule(address)[name];
    } catch {
      // This version has it at one of the next addresses.
    }
  }
  return null;
}

/* The way to the functions of macOS. If Firefox moves this module once more, only the native
 * parts are missing, while all others continue to work. */
export const ctypes =
  find("ctypes", "moz-src:///toolkit/components/ctypes/ctypes.sys.mjs", "resource://gre/modules/ctypes.sys.mjs") ?? { StructType: class {} };

/* The menu with the services for sharing a page. */
export const sharingUtils = () =>
  find("SharingUtils", "moz-src:///browser/components/sharing/SharingUtils.sys.mjs", "resource:///modules/SharingUtils.sys.mjs");
