/* The part of the glass that runs in the process of each page.
 *
 *   Report    the scroll position, the colors of the page, and the header that a website
 *             keeps at the top.
 *   Picture   a small picture of the page around its upper edge. The process of the page
 *             draws it, so that the browser has its time for scrolling.
 *
 * Whatever keeps its place while the page scrolls does not belong in this picture. The
 * script leaves out these areas, and earlier pictures show what is behind them.
 */

/* One scale for both sides: the message in both directions, and everything about pictures. */
export const MESSAGE = "kalahari:page";

export const settings = {
  scale: 0.25, // resolution of the picture, which is blurred anyway
  // A picture reaches only a little beyond the bar, and further where the page is heading.
  reach: { least: 80, most: 500, time: 160, resting: 1000 }, // px, px, ms of scrolling, and px
  // While nothing moves, there is time for a larger picture, which is ready when scrolling
  // starts or while a busy page cannot deliver another one.
  rest: { after: 250, every: 5000, distance: 400 }, // ms, ms, and px of scrolling
  refresh: { moving: 16, both: 33, scrolling: 100 }, // ms between pictures
  load: { moving: 0.5, both: 0.2, still: 0.05 }, // share of the time that a page may spend on pictures at most
  calm: 30, // so many equal pictures in a row, and nothing seems to move by itself
  // Whether something moves by itself is decided for small cells (in px of the picture). Many
  // websites remove or load something while they scroll. A cell only counts if it changes so
  // many times with short breaks, or if the page has not been scrolled for a while (in ms).
  lively: { cell: 8, times: 4, pause: 400, resting: 300 },
};

/* The source code for Firefox's message manager. */
export const source = () => "data:," + encodeURIComponent(`(${script})(${JSON.stringify(MESSAGE)}, ${JSON.stringify(settings)})`);

function script(message, settings) {
  /* global addEventListener, addMessageListener, content, sendAsyncMessage, ChromeUtils, Cu */
  const styleOf = node => content.getComputedStyle(node);
  const parentOf = node => node.assignedSlot || node.parentNode || node.host;
  const pageId = () => content.windowGlobalChild.innerWindowId;

  /* Elements with a fixed place that let the mouse through. Firefox does not name them when
   * it is asked what lies at some point. */
  let unseen = { time: 0, nodes: [] };
  const findUnseen = pause => {
    const now = Date.now();
    if (now - unseen.time > pause) {
      const all = content.document.querySelectorAll("body *");
      unseen = { time: now, nodes: [] };
      for (let i = 0; i < all.length && i < 8000; i++) {
        const { position, pointerEvents } = styleOf(all[i]);
        if (pointerEvents == "none" && /fixed|sticky/.test(position)) {
          unseen.nodes.push(new WeakRef(all[i]));
        }
      }
    }
  };
  const unseenNodes = () => unseen.nodes.map(node => node.deref()).filter(node => node?.isConnected && styleOf(node).opacity >= 0.1);

  /* ---- Header ----------------------------------------------------------- */

  /* The header that a website keeps at the top, by the rules of WebKit (fixedContainerEdges
   * in LocalFrameView.cpp). Safari looks for it until the user clicks, types or scrolls for
   * the first time, and in any case until the page has arrived completely. From then on, it
   * only checks whether this header still exists. */
  const EDGE = 4; // px below the top, where the header is looked up
  const SAMPLES = 29; // points in a row, if the styles of the header name no color
  const PREDOMINANT = 0.67 * SAMPLES; // so many of them make a color the main one
  const isClear = color => color == "transparent" || /^rgba\(.*, 0\)$/.test(color);
  const channels = color => (color.match(/[\d.]+/g) || []).map(Number);
  let header = null; // { node, layers, isBlurred, isCover, isVeil }
  let page = 0; // the page to which it belongs
  let isTouched = false; // the user has done something
  let isSettled = false;
  let wheeled = 0; // time of the last movement by the user

  const deepest = (root, x, y) => {
    const node = root.elementFromPoint(x, y);
    const shadow = node?.openOrClosedShadowRoot;
    return shadow && shadow != root ? deepest(shadow, x, y) || node : node;
  };
  const lineage = function* (node) {
    for (; node?.nodeType; node = parentOf(node)) {
      if (node.nodeType == 1) {
        yield node;
      }
    }
  };

  /* How long an element is compared with the window: -1 is shorter, 1 is longer. */
  const compare = (length, view) => (length < 0.9 * (view - 2 * EDGE) ? -1 : length < 1.05 * (view - 2 * EDGE) ? 0 : 1);

  const describe = (node, { width, height }) => {
    const style = styleOf(node);
    const box = node.getBoundingClientRect();
    const { position, visibility, opacity, backdropFilter, backgroundColor, backgroundImage, zIndex } = style;
    const hasBackground = !isClear(backgroundColor) || backgroundImage != "none";
    const isBlurred = backdropFilter != "none";
    const isReplaced = /^(img|video|canvas|iframe|svg|object|embed)$/.test(node.localName);
    const isHidden = visibility != "visible" || opacity < 0.1 || (!hasBackground && !isBlurred && !node.firstChild && !node.openOrClosedShadowRoot && !isReplaced);
    const [wide, tall] = [compare(box.width, width), compare(box.height, height)];
    const color = !isHidden && wide >= 0 && box.width > 10 && box.height > 10 && !isClear(backgroundColor) ? backgroundColor : null;
    let kind = "none";
    if (/fixed|sticky/.test(position)) {
      const isVeil = wide >= 0 && tall >= 0 && hasBackground && !node.firstChild && (opacity < 1 || channels(backgroundColor)[3] < 1);
      if (isHidden) {
        kind = "none";
      } else if (wide < 0) {
        kind = tall < 0 ? "small" : "sidebar";
      } else if (isVeil) {
        kind = "veil";
      } else if (tall > 0 || (tall == 0 && wide == 0 && zIndex < 0)) {
        kind = "none"; // moves with the page, or is only a wallpaper
      } else {
        kind = tall == 0 && wide == 0 ? "window" : "header";
      }
    }
    return { kind, box, color, isBlurred: isBlurred && !isHidden, position };
  };

  const pageColor = () => [content.document.body, content.document.documentElement].map(node => node && styleOf(node).backgroundColor).find(color => color && !isClear(color)) || "rgb(255, 255, 255)";
  const over = (front, back) => {
    const [r, g, b, alpha = 1] = channels(front);
    const below = channels(back);
    return [r, g, b].map((value, i) => below[i] + (value - below[i]) * alpha);
  };
  const isSimilar = (one, other) => one.reduce((sum, value, i) => sum + (value - other[i]) ** 2, 0) <= 36;

  /* Whether a narrow header and the sidebars next to it fill the row together. */
  const fillsRow = (node, { box, isBlurred, position }, view) => {
    const colorOf = element => over(styleOf(element).backgroundColor, pageColor());
    const own = colorOf(node);
    const covered = (start, end) => {
      const hit = end > start && deepest(content.document, (start + end) / 2, EDGE);
      if (!hit) {
        return 0;
      }
      if (position == "sticky" && hit.contains(node)) {
        const ground = [...lineage(hit)].find(element => !isClear(styleOf(element).backgroundColor));
        return isSimilar(own, ground ? colorOf(ground) : over(pageColor(), pageColor())) ? end - start : 0;
      }
      for (const element of lineage(hit)) {
        const other = describe(element, view);
        if (other.kind == "sidebar") {
          const isAlike = (isBlurred && other.isBlurred) || isSimilar(own, colorOf(element));
          return isAlike ? Math.max(0, Math.min(other.box.right, end) - Math.max(other.box.left, start)) : 0;
        }
      }
      return 0;
    };
    const left = Math.max(box.left, EDGE);
    const right = Math.min(box.right, view.width - EDGE);
    return right > left && right - left + covered(EDGE, left) + covered(right, view.width - EDGE) >= 0.9 * (view.width - 2 * EDGE);
  };

  /* The main color of everything that keeps its place in the first row, without texts and
   * pictures. "many" stands for several colors, null for none. */
  const sample = view => {
    const counts = new Map();
    for (let i = 0; i < SAMPLES; i++) {
      const x = EDGE + ((view.width - 2 * EDGE - 1) * i) / (SAMPLES - 1);
      let color = null;
      const layers = [];
      for (const node of lineage(deepest(content.document, x, EDGE))) {
        const { backgroundColor, backgroundImage, position } = styleOf(node);
        if (backgroundImage != "none") {
          layers.push("many");
        } else if (!isClear(backgroundColor)) {
          layers.push(backgroundColor);
        }
        if (/fixed|sticky/.test(position)) {
          color = layers.length ? layers.join("|") : null;
          break;
        }
      }
      if (color) {
        counts.set(color, (counts.get(color) || 0) + 1);
      }
    }
    if (!counts.size) {
      return null;
    }
    const [[color, count]] = [...counts].sort((one, other) => other[1] - one[1]);
    return count > PREDOMINANT && !color.includes("many") ? color.split("|") : "many";
  };

  const lookFrom = (start, view) => {
    const layers = [];
    let isBlurred = false;
    for (const node of lineage(start)) {
      const { kind, box, color, isBlurred: blurs, position } = describe(node, view);
      if (blurs) {
        isBlurred = true;
      } else if (color) {
        layers.push(color);
      }
      const isHeader = kind == "small" ? fillsRow(node, { box, isBlurred: blurs, position }, view) : kind != "none";
      if (isHeader) {
        const isCover = /window|veil|sidebar/.test(kind); // a pop-up, a curtain or a sidebar
        const found = { node: new WeakRef(node), layers, isBlurred, isCover, isVeil: kind == "veil" };
        if (!isBlurred && new Set(layers).size != 1) {
          const color = sample(view);
          found.isBlurred = color == "many";
          found.layers = Array.isArray(color) ? color : layers;
        }
        return found;
      }
    }
    return null;
  };

  /* The frontmost header, whether it lets the mouse through or not. */
  const look = view => {
    findUnseen(1000);
    const x = view.width / 2;
    const others = unseenNodes().filter(node => {
      const { left, right, top, bottom } = node.getBoundingClientRect();
      return left <= x && right > x && top <= EDGE && bottom > EDGE;
    });
    const level = ({ node }) => parseInt(styleOf(node.deref()).zIndex) || 0;
    return [deepest(content.document, x, EDGE), ...others]
      .map(node => lookFrom(node, view))
      .filter(Boolean)
      .reduce((front, found) => (!front || level(found) >= level(front) ? found : front), null);
  };

  const exists = node => {
    const { visibility } = node?.isConnected ? styleOf(node) : {};
    return !!node?.getClientRects().length && (visibility == "visible" || node.localName == "header");
  };

  const updateHeader = view => {
    if (pageId() != page) {
      page = pageId();
      header = null;
      isTouched = isSettled = false;
    }
    const found = isSettled ? null : look(view);
    isSettled = isTouched && content.document.readyState != "loading";
    if (found?.isCover && header) {
      const { layers, isBlurred, isVeil } = header;
      header = { ...found, layers, isBlurred, isVeil };
    } else if (found && (found.isBlurred || found.layers.length || !header)) {
      header = found;
    } else if (!exists(header?.node.deref())) {
      header = found;
    }
  };

  /* Before the first action of the user takes effect, the header is looked up once more. */
  const settle = () => {
    if (!isTouched && content?.visualViewport && content.document?.documentElement) {
      updateHeader(content.visualViewport);
      isTouched = true;
      isSettled = content.document.readyState != "loading";
    }
  };
  for (const type of ["mousedown", "keydown", "touchend"]) {
    addEventListener(type, event => event.isTrusted && settle(), { capture: true, passive: true });
  }
  addEventListener("wheel", event => (wheeled = event.isTrusted ? Date.now() : wheeled), { capture: true, passive: true });
  addEventListener(
    "scroll",
    () => {
      if (Date.now() - wheeled < 3000 && content.scrollY > 0) {
        settle();
      }
    },
    { capture: true, passive: true }
  );

  /* ---- Report ------------------------------------------------------------ */

  let queued = 0; // time of the last request, which a page change can swallow

  const report = () => {
    queued = 0;
    const view = content?.visualViewport;
    const root = content?.document?.documentElement;
    if (!view || !root) {
      return;
    }
    const { body } = content.document;
    const { colorScheme, backgroundColor } = styleOf(root);
    const dark = content.matchMedia("(prefers-color-scheme: dark)").matches;
    updateHeader(view);
    sendAsyncMessage(message, {
      id: pageId(),
      x: view.pageLeft,
      y: view.pageTop,
      end: content.scrollMaxY,
      time: Date.now(),
      width: view.width,
      isStyled: colorScheme != "normal",
      isDark: /dark/.test(colorScheme) && (dark || !/light/.test(colorScheme)),
      page: [body ? styleOf(body).backgroundColor : "transparent", backgroundColor],
      header: header && { layers: header.layers, isBlurred: header.isBlurred, isVeil: header.isVeil },
      wallpaper: !!body?.matches(".lightWallpaper, .darkWallpaper"),
    });
    follow(view);
  };
  const queue = () => {
    if (content && Date.now() - queued > 100) {
      queued = Date.now();
      content.requestAnimationFrame(report);
    }
  };
  for (const type of ["scroll", "resize", "load", "pageshow", "DOMContentLoaded", "transitionend"]) {
    addEventListener(type, queue, { capture: true, passive: true });
  }

  /* ---- Picture ----------------------------------------------------------- */

  const { scale, reach, rest, refresh, load, lively } = settings;

  let bar = null; // { above, width, height }, the place of the bar in px of the browser
  let asked = 0; // time of the last request. Without further ones, there are no pictures.
  let store = null; // everything that is known about the page around the bar
  let sent = null; // rows that the browser knows, and when it got them
  let large = null; // the same for the last large picture
  let calm = settings.calm;
  let cells = new Map(); // place in the page -> { row, column, times, time, isLively }
  let cost = 0; // ms for the last picture
  let shot = 0; // time of the last picture
  let speed = 0; // px per ms
  let moved = 0; // time of the last movement
  let lastY = 0;
  let isShotQueued = false;

  addMessageListener(message, ({ data }) => {
    bar = data.bar;
    asked = Date.now();
    if (data.colors) {
      queue();
    }
    if (!bar) {
      store = null;
    } else if (asked - shot > cost / load.still) {
      shootSoon();
    }
  });
  // The canvas belongs to the page, which has to be free to go.
  addEventListener("pagehide", ({ target }) => target == content?.document && (store = null), true);

  /* Pictures wait until the page has drawn itself, because its layout is up to date then. */
  const shootSoon = (pause = 0) => {
    if (!isShotQueued && content) {
      isShotQueued = true;
      content.setTimeout(() => {
        isShotQueued = false;
        shoot();
      }, pause);
    }
  };
  addEventListener("pageshow", ({ target }) => target == content?.document && (isShotQueued = false), true);

  const place = view => {
    const zoom = bar.width / view.width; // includes the zoom of the page
    const top = view.pageTop - bar.above / zoom;
    return { zoom, top, bottom: top + bar.height / zoom };
  };

  /* After each movement: whether the last picture is still sufficient. */
  const follow = view => {
    const now = ChromeUtils.now();
    if (view.pageTop != lastY) {
      const current = (view.pageTop - lastY) / Math.max(4, now - moved);
      speed = now - moved > 200 ? current : 0.6 * speed + 0.4 * current;
      moved = now;
      lastY = view.pageTop;
      if (bar) {
        const { top, bottom } = place(view);
        const next = speed * reach.time * 0.4;
        const isShort = !sent || (sent.top > 0 && Math.min(top, top + next) < sent.top) || Math.max(bottom, bottom + next) > sent.bottom;
        if (isShort || Date.now() - shot > refresh.scrolling) {
          shootSoon();
        }
      }
    }
  };

  const contextOf = (width, height) => {
    const canvas = content.document.createElementNS("http://www.w3.org/1999/xhtml", "canvas");
    canvas.width = width;
    canvas.height = height;
    return canvas.getContext("2d", { willReadFrequently: true });
  };

  /* All rows count from the top of the page, so that pictures fit together. */
  const prepare = ({ pageLeft, width }, zoom, count) => {
    const key = [pageId(), content.location.href, pageLeft, width, zoom].join(" ");
    if (store?.key != key || store.count < count) {
      const columns = Math.ceil(bar.width * scale);
      store = { key, columns, count, first: 0, known: contextOf(columns, count), fresh: contextOf(columns, count) };
      sent = large = null;
      cells = new Map();
    }
    return store;
  };

  /* Elements that keep their place while the page scrolls, or belong to such an element. */
  const holders = new WeakMap(); // node -> { time, holder }
  const holderOf = (node, now) => {
    let entry = holders.get(node);
    if (!entry || now - entry.time > 1000) {
      const { position } = styleOf(node);
      const parent = /fixed|sticky/.test(position) ? null : parentOf(node);
      const next = parent?.nodeType == 11 ? parent.host : parent;
      entry = { time: now, holder: parent ? next?.nodeType == 1 && holderOf(next, now) : { node: new WeakRef(node), isFixed: position == "fixed" } };
      holders.set(node, entry);
    }
    return entry.holder;
  };
  /* From which height in the window on an element does not scroll by the upper edge. A sticky
   * element moves with the page until it reaches its place, and again at the end of its parent. */
  const limitOf = holder => {
    const node = holder.node.deref();
    if (!node || holder.isFixed) {
      return -Infinity;
    }
    const place = parseFloat(styleOf(node).top);
    const way = node.getBoundingClientRect().top - place;
    return way > 1.5 ? way : way > -1.5 ? -Infinity : Infinity;
  };

  /* The boxes of all these elements between two places of the page. */
  const heldBoxes = (top, bottom) => {
    const { innerWidth, innerHeight, scrollY, windowUtils } = content;
    const now = Date.now();
    const boxes = [];
    const limits = new Map();
    const add = node => {
      const holder = holderOf(node, now);
      if (holder && !limits.has(holder)) {
        limits.set(holder, limitOf(holder));
      }
      if (holder && limits.get(holder) < Infinity) {
        const { left, right, width, height, top: upper, bottom: lower } = node.getBoundingClientRect();
        // Something as large as the window is behind or around the page.
        if (!(width >= 0.9 * innerWidth && height >= 0.9 * innerHeight)) {
          boxes.push({ left, right, top: Math.max(upper, limits.get(holder)), bottom: lower });
        }
      }
    };
    const nodes = windowUtils.nodesFromRect(0, top - scrollY, 0, innerWidth, bottom - top, 0, true, false, false);
    for (const node of nodes) {
      if (node.nodeType == 1) {
        add(node);
      }
    }
    for (const node of unseenNodes()) {
      add(node);
      [...node.querySelectorAll("*")].slice(0, 200).forEach(add);
    }
    return boxes;
  };

  /* Which cells move by themselves. As soon as a cell is behind the bar, Firefox does not draw it
   * any more, and only the pictures know its present content. Returns whether one of them has
   * just moved. */
  const judge = (changed, { across, now, first, last, edge, isResting }) => {
    let isMoving = false;
    for (const key of changed) {
      const cell = cells.get(key) ?? { row: Math.floor(key / across), column: key % across, times: 0, time: 0, isLively: false };
      cell.times = now - cell.time < lively.pause ? cell.times + 1 : 1;
      cell.time = now;
      cell.isLively ||= isResting || cell.times >= lively.times;
      cells.set(key, cell);
      isMoving ||= cell.isLively || cell.times > 1;
    }
    for (const [key, { row, time }] of cells) {
      const [upper, lower] = [row * lively.cell, (row + 1) * lively.cell];
      const isOld = now - time > lively.pause;
      if (lower <= first || upper >= last || (isOld && upper >= edge)) {
        cells.delete(key);
      }
    }
    return isMoving;
  };

  /* The part of a picture that moves by itself: 1 for each pixel of these cells. */
  const maskOf = ({ first, last, columns }) => {
    const all = [...cells.values()].filter(({ isLively }) => isLively);
    if (!all.length) {
      return null;
    }
    const mask = new Uint8Array(columns * (last - first));
    for (const { row, column } of all) {
      const [left, right] = [column * lively.cell, Math.min(columns, (column + 1) * lively.cell)];
      for (let y = Math.max(first, row * lively.cell); y < Math.min(last, (row + 1) * lively.cell); y++) {
        mask.fill(1, (y - first) * columns + left, (y - first) * columns + right);
      }
    }
    return mask;
  };

  const shoot = () => {
    const view = content?.visualViewport;
    const root = content?.document?.documentElement;
    if (!bar || !view?.width || !root || content.document.hidden || Date.now() - asked > 3000) {
      return;
    }
    const start = ChromeUtils.now();
    const now = Date.now();
    const { zoom, top, bottom } = place(view);
    const ratio = scale * zoom;
    const current = start - moved < 150 ? speed : 0;
    const isOld = !large || Math.abs(large.y - top) > rest.distance || now - large.time > rest.every;
    const isLarge = isOld && !current && calm >= settings.calm / 4 && start - moved > rest.after;
    const least = isLarge ? reach.resting : reach.least;
    const way = Math.max(-reach.most, Math.min(reach.most, current * reach.time * 1.5));
    const first = Math.max(0, Math.floor((top - least + Math.min(0, way)) * ratio));
    const last = Math.max(first + 1, Math.ceil((bottom + least + Math.max(0, way)) * ratio));
    const { known, fresh, columns, count } = prepare(view, zoom, Math.ceil((2 * reach.resting + reach.most + bottom - top) * ratio) + 4);
    if (first < store.first || last > store.first + count) {
      const next = Math.max(0, Math.round((first + last - count) / 2));
      known.globalCompositeOperation = "copy";
      known.drawImage(known.canvas, 0, store.first - next);
      known.globalCompositeOperation = "source-over";
      store.first = next;
    }
    const rows = last - first;
    const offset = first - store.first;

    const { colorScheme } = styleOf(root);
    const isDark = /dark/.test(colorScheme) && (content.matchMedia("(prefers-color-scheme: dark)").matches || !/light/.test(colorScheme));
    const isHome = /^about:(newtab|home)/.test(content.document.documentURI);
    const background = isHome ? "transparent" : isDark ? "rgb(28, 27, 34)" : "white";
    fresh.setTransform(1, 0, 0, 1, 0, 0);
    fresh.clearRect(0, 0, columns, rows);
    fresh.setTransform(ratio, 0, 0, ratio, 0, 0);
    try {
      fresh.drawWindow(content, view.pageLeft, first / ratio, view.width, rows / ratio, background, fresh.DRAWWINDOW_DO_NOT_FLUSH | fresh.DRAWWINDOW_ASYNC_DECODE_IMAGES);
    } catch {
      return;
    }
    fresh.setTransform(1, 0, 0, 1, 0, 0);
    if (isLarge) {
      findUnseen(rest.every);
    }
    if (isHome) {
      known.clearRect(0, offset, columns, rows);
    } else {
      const { scrollX, scrollY } = content;
      for (const { left, right, top: upper, bottom: lower } of heldBoxes(first / ratio, last / ratio)) {
        const [x1, x2] = [Math.floor((left + scrollX - view.pageLeft) * ratio), Math.ceil((right + scrollX - view.pageLeft) * ratio)];
        const [y1, y2] = [Math.floor((upper + scrollY) * ratio) - first, Math.ceil((lower + scrollY) * ratio) - first];
        fresh.clearRect(x1, y1, x2 - x1, Math.max(0, y2 - y1));
      }
    }

    // Whether something has changed by itself, on the whole picture and behind the bar.
    const pixels = () => Cu.cloneInto(known.getImageData(0, offset, columns, rows).data, {});
    const before = pixels();
    known.drawImage(fresh.canvas, 0, 0, columns, rows, 0, offset, columns, rows);
    const after = pixels();
    const changed = new Set(); // cells, by their number
    const across = Math.ceil(columns / lively.cell);
    let isChanged = false;
    // An odd step, so that all three colors take part.
    for (let i = 0; i < after.length; i += 7) {
      if (Math.abs(before[i] - after[i]) > 1) {
        isChanged = true;
        if (before[i | 3] == 255) {
          const pixel = i >> 2;
          const row = Math.floor((first + Math.floor(pixel / columns)) / lively.cell);
          changed.add(row * across + Math.floor((pixel % columns) / lively.cell));
        }
      }
    }
    const isMoving = judge(changed, { across, now, first, last, edge: bottom * ratio, isResting: start - moved > lively.resting });
    calm = isMoving ? 0 : calm + 1;
    const mask = maskOf({ first, last, columns });
    const isLively = !!mask;

    const isKnown = sent && !isChanged && !isLarge && sent.isLively == isLively && first / ratio >= sent.top && last / ratio <= sent.bottom && now - sent.time < rest.every;
    if (!isKnown) {
      sendAsyncMessage(message + ":picture", { id: pageId(), x: view.pageLeft, width: view.width, ratio, first, last, columns, isLarge, mask, time: now, pixels: after });
      sent = { top: first / ratio, bottom: last / ratio, time: now, isLively };
      if (isLarge) {
        large = { y: top, time: now };
      }
    }
    shot = now;
    // The rare large pictures say nothing about the next one.
    cost = isLarge ? cost : ChromeUtils.now() - start;
    if (calm < settings.calm && (!current || isLively)) {
      const kind = current ? "both" : "moving";
      const pause = Math.max(refresh[kind], cost / load[kind]) - cost - 4;
      shootSoon(Math.max(0, pause));
    }
  };

  queue();
}
