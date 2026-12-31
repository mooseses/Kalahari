/* The outline of Safari's panels: a rounded rectangle with an arrow at its top.
 *
 * macOS fills the window of a panel with Liquid Glass, for which Firefox uses an
 * NSGlassEffectView. A mask gives this view the outline. Everywhere else, the background of the
 * stylesheet gets the same outline.
 */

import { maskPanel } from "chrome://kalahari/content/macos.sys.mjs";

const RADIUS = 20;

/* As an SVG path. "x" is the place of the tip. */
export function outline(width, height, arrow, x, inset = 0) {
  const [left, top, right, bottom] = [inset, arrow + inset, width - inset, height - inset];
  const r = RADIUS - inset;
  const k = r * 0.4; // close to the continuous curve of Apple
  const tip = inset * 1.4;
  return [
    `M${left + r} ${top}`,
    `H${x - 15.6}`,
    `C${x - 13} ${top} ${x - 12} ${top - 1.2} ${x - 11} ${top - 2.2}`,
    `L${x - 4.2} ${1.8 + tip}`,
    `C${x - 2} ${tip - 0.6} ${x + 2} ${tip - 0.6} ${x + 4.2} ${1.8 + tip}`,
    `L${x + 11} ${top - 2.2}`,
    `C${x + 12} ${top - 1.2} ${x + 13} ${top} ${x + 15.6} ${top}`,
    `H${right - r}`,
    `C${right - k} ${top} ${right} ${top + k} ${right} ${top + r}`,
    `V${bottom - r}`,
    `C${right} ${bottom - k} ${right - k} ${bottom} ${right - r} ${bottom}`,
    `H${left + r}`,
    `C${left + k} ${bottom} ${left} ${bottom - k} ${left} ${bottom - r}`,
    `V${top + r}`,
    `C${left} ${top + k} ${left + k} ${top} ${left + r} ${top}`,
    "Z",
  ].join("");
}

export class PanelShape {
  constructor(window, panel, list, { width, arrow }) {
    Object.assign(this, { window, panel, list, width, arrow });
    list.style.setProperty("--ct-panel-arrow", `${arrow}px`);
    list.style.width = `${width}px`;
  }

  /* As soon as the panel has its place. Close to the edge of the screen, the arrow is not in
   * the middle. */
  update(anchor) {
    const { window, panel, list, width, arrow } = this;
    const { height } = list.getBoundingClientRect();
    const box = anchor.getBoundingClientRect();
    const middle = window.mozInnerScreenX + box.x + box.width / 2 - list.screenX;
    const x = Math.max(RADIUS + 16, Math.min(width - RADIUS - 16, Number.isFinite(middle) ? middle : width / 2));
    const path = outline(width, height, arrow, x);
    list.style.setProperty("--ct-panel-shape", `path("${path}")`);
    const scale = window.devicePixelRatio;
    const canvas = window.document.createElementNS("http://www.w3.org/1999/xhtml", "canvas");
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    const context = canvas.getContext("2d");
    context.scale(scale, scale);
    context.fill(new window.Path2D(path));
    const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
    const isNative = maskPanel(window, panel, { data, width: canvas.width, height: canvas.height });
    list.toggleAttribute("ct-native-shape", isNative);

    // The bright edge, and the dark line around it.
    const lines = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" fill="none"><path d="${outline(width, height, arrow, x, 0.75)}" stroke="white" stroke-opacity="0.32" stroke-width="0.75"/><path d="${outline(width, height, arrow, x, 0.25)}" stroke="black" stroke-opacity="0.6" stroke-width="0.5"/></svg>`;
    list.style.setProperty("--ct-panel-edge", `url("data:image/svg+xml,${encodeURIComponent(lines)}")`);
  }
}
