/* The material of the bar: "glass" as in Safari, or "flat" fills in shades of the bar. Without a
 * choice, macOS has glass and every other system the flat style. flat.css contains the same
 * condition. */

export const STYLE = "kalahari.style";

export function isFlat() {
  const style = Services.prefs.getStringPref(STYLE, "");
  return style == "flat" || (style != "glass" && Services.appinfo.OS != "Darwin");
}
