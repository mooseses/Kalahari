/* The page behind the bar on every system without the layers of macOS (page-layers.sys.mjs), with
 * the same methods.
 *
 * The pictures of the page lie on a long strip behind a blurred pane, and only this strip has
 * to move. Firefox draws the page and the bar in one process, which also moves the page
 * while it scrolls. An animation of the strip runs there as well. With the same curve and the
 * same start as the movement of the page, both arrive in the same frame.
 */

const { prefs } = Services;

// A page that scrolls appears one frame of the display later than an animation with the same
// start (measured at 30 and 60 Hz).
const LATE = 1;

const TRUST = {
  late: 70, // ms by which the position in a report can be older than the report
  early: 25, // ms by which it can be newer
  near: 8, // px that it may differ from the curve
  silent: 90, // ms after which a page that really scrolls has reported something
  settle: 150, // ms after the end, until the last report counts in any case
};

const intOf = (name, other) => prefs.getIntPref(name, other);
const floatOf = (name, other) => parseFloat(prefs.getStringPref(name, "")) || other;

/* A cubic curve as in CSS, from (0, 0) to (1, 1). */
class Curve {
  constructor(...points) {
    this.points = points;
  }

  part(t, one, two) {
    return 3 * (1 - t) ** 2 * t * one + 3 * (1 - t) * t ** 2 * two + t ** 3;
  }

  slope(t, one, two) {
    return 3 * (1 - t) ** 2 * one + 6 * (1 - t) * t * (two - one) + 3 * t ** 2 * (1 - two);
  }

  /* The point at which the curve has reached this share of its time. */
  find(time) {
    let [low, high] = [0, 1];
    for (let i = 0; i < 24; i++) {
      const middle = (low + high) / 2;
      this.part(middle, this.points[0], this.points[2]) < time ? (low = middle) : (high = middle);
    }
    return (low + high) / 2;
  }

  at(time) {
    return time <= 0 ? 0 : time >= 1 ? 1 : this.part(this.find(time), this.points[1], this.points[3]);
  }

  speed(time) {
    const [x1, y1, x2, y2] = this.points;
    if (time <= 0 || time >= 1) {
      return 0;
    }
    const t = this.find(time);
    return this.slope(t, y1, y2) / Math.max(1e-6, this.slope(t, x1, x2));
  }
}

/* The movement of a page after steps of a mouse wheel, by the rules of Firefox
 * (ScrollAnimationBezierPhysics.cpp). Places are in px of the screen, times in ms. */
class Glide {
  constructor(from, time) {
    this.from = this.first = this.to = from;
    this.start = this.end = this.began = time;
    this.lines = 0;
    this.isLimited = false;
  }

  at(time) {
    return this.end > this.start ? this.from + (this.to - this.from) * this.curve.at((time - this.start) / (this.end - this.start)) : this.to;
  }

  /* Another step. Returns whether the movement changes. */
  add(time, to) {
    const name = "general.smoothScroll.mouseWheel.duration";
    const [least, most] = [intOf(name + "MinMS", 200), intOf(name + "MaxMS", 200)];
    const ratio = Math.max(1, intOf("general.smoothScroll.durationToIntervalRatio", 200) / 100);
    const isRunning = time < this.end;
    if (!isRunning) {
      // Firefox imagines earlier steps with the longest pauses that make a difference.
      this.times = [1, 2, 3].map(i => time - (i * most) / ratio);
    }
    const pause = Math.trunc((time - this.times[2]) / 3);
    this.times = [time, ...this.times.slice(0, 2)];
    const length = Math.max(least, Math.min(most, Math.trunc(pause * ratio)));
    if (isRunning && to == this.to && time + length > this.end) {
      return false;
    }
    const from = this.at(time);
    const speed = isRunning ? ((this.to - this.from) * this.curve.speed((time - this.start) / (this.end - this.start))) / (this.end - this.start) : 0;
    const start = floatOf("general.smoothScroll.currentVelocityWeighting", 0.25);
    const stop = 1 - floatOf("general.smoothScroll.stopDecelerationWeighting", 0.4);
    const slope = to == from ? 0 : (speed * length) / (to - from);
    const size = Math.sqrt(1 + slope ** 2);
    this.curve = to == from ? new Curve(0, 0, stop, 1) : new Curve(start / size, (slope * start) / size, stop, 1);
    Object.assign(this, { from, to, start: time, end: time + length });
    return true;
  }
}

// How far one line of the wheel moves a page (in px of the screen at 100 %), once it is known.
let line = 0;

export class PageStrip {
  /* Whether Firefox moves pages by the curve above. */
  static get isSmooth() {
    return prefs.getBoolPref("general.smoothScroll", true) && prefs.getBoolPref("general.smoothScroll.mouseWheel", true) && !prefs.getBoolPref("general.smoothScroll.msdPhysics.enabled", false);
  }

  constructor(bar, box, pageBounds) {
    this.window = bar.window;
    this.box = box;
    this.strip = bar.html("div", "ct-strip", box);
    this.cut = bar.html("div", "ct-cut", this.strip);
    this.roll = bar.html("div", "ct-roll", this.cut);
    this.pane = bar.html("div", "ct-pane", box);
    this.canvases = [];
    this.layers = { enabled: true, scale: 1, page: pageBounds };
    this.isOwn = true;
    this.offset = 0;
    this.glide = null;
    this.animations = [];
    this.isTrusted = true;
    this.frame = 1000 / 60;
    this.pauses = [];
  }

  show(visible) {
    this.box.toggleAttribute("ct-moving", visible);
    if (!visible) {
      this.stop();
    }
  }

  forget() {
    this.stop();
    this.isTrusted = true;
    this.place = null;
  }

  remove() {
    this.stop();
    this.strip.remove();
    this.pane.remove();
  }

  fillSides() {}

  /* The newest picture lies on top. */
  setPictures(pictures) {
    pictures.forEach(({ id, y, width, height, sharp }, i) => {
      const canvas = (this.canvases[i] ??= this.roll.appendChild(this.window.document.createElementNS("http://www.w3.org/1999/xhtml", "canvas")));
      canvas.hidden = false;
      if (canvas.shows != id) {
        canvas.shows = id;
        const { pixels, columns, rows } = sharp;
        if (canvas.width != columns || canvas.height != rows) {
          canvas.width = columns;
          canvas.height = rows;
        }
        canvas.getContext("2d").putImageData(new this.window.ImageData(new Uint8ClampedArray(pixels), columns, rows), 0, 0);
      }
      Object.assign(canvas.style, { top: `${y}px`, width: `${width}px`, height: `${height}px` });
    });
    this.canvases.slice(pictures.length).forEach(canvas => (canvas.hidden = true));
  }

  paint({ tint, alpha, page, empty }, bounds) {
    const place = this.layers.page();
    this.above = place.top - bounds.y;
    this.size = bounds;
    const css = color => `rgb(${color.map(Math.round).join(" ")}`;
    const look = {
      "--ct-tint": `${css(tint)} / ${alpha})`,
      "--ct-ground": `${css(page)})`,
      "--ct-sky": `${css(empty)})`,
      "--ct-left": `${place.left - bounds.x}px`,
      "--ct-width": `${place.width}px`,
    };
    for (const [name, value] of Object.entries(look)) {
      if (this.box.style.getPropertyValue(name) != value) {
        this.box.style.setProperty(name, value);
      }
    }
    if (!this.glide) {
      this.moveTo(this.offset);
    }
  }

  /* Firefox only moves an element by itself that is not much larger than the window. As such, the
   * strip has just the part of the page that passes the bar between two positions. */
  reach(one, other) {
    const { window, above, size } = this;
    if (!size) {
      return;
    }
    const first = Math.min(one, other) - above;
    const last = Math.max(one, other) - above + size.height;
    if (first >= this.first && last <= this.last) {
      return;
    }
    const most = 1.1 * Math.max(window.innerWidth, window.innerHeight);
    const spare = Math.max(20, (Math.min(most, (most * most) / size.width) - (last - first)) / 2);
    this.first = Math.floor(first - spare);
    this.last = Math.ceil(last + spare);
    Object.assign(this.cut.style, { top: `${this.first}px`, height: `${this.last - this.first}px` });
    this.roll.style.top = `${-this.first}px`;
  }

  moveTo(offset) {
    this.offset = offset;
    this.reach(offset, offset);
    const value = `translateY(${(this.above ?? 0) - offset}px)`;
    if (this.strip.style.transform != value) {
      this.strip.style.transform = value;
    }
  }

  stop() {
    this.glide = null;
    this.cancel();
  }

  cancel() {
    this.animations.forEach(animation => animation.cancel());
    this.animations = [];
  }

  /* A step of the wheel on a page with this zoom and last possible position. Firefox counts from
   * the moment at which it deals with the step, and not from the step itself. */
  glideBy(lines, { zoom, end }) {
    const { window, offset } = this;
    const time = window.performance.now();
    if (!PageStrip.isSmooth || !(end > 0)) {
      return;
    }
    line ||= this.measure();
    if (!this.glide || time > this.glide.end + TRUST.settle) {
      this.stop();
      this.glide = new Glide(offset, time);
      this.misses = 0;
    }
    const { glide } = this;
    const wanted = glide.to + lines * line * zoom;
    const to = Math.min(end, Math.max(0, wanted));
    glide.isLimited ||= to != wanted;
    glide.lines += lines * zoom;
    if (!glide.add(time, to) || !this.isTrusted) {
      return;
    }
    const { above = 0 } = this;
    this.reach(glide.from, glide.to);
    const next = this.strip.animate([{ transform: `translateY(${above - glide.from}px)` }, { transform: `translateY(${above - glide.to}px)` }], {
      duration: glide.end - glide.start,
      easing: `cubic-bezier(${glide.curve.points.map(value => value.toFixed(5)).join(", ")})`,
      fill: "forwards",
    });
    next.startTime = time + LATE * this.frame;
    // Until then, the previous movement continues below the new one.
    while (this.animations[1]?.startTime < time - 100) {
      this.animations.shift().cancel();
    }
    this.animations.push(next);
  }

  /* The height of a line, by which Firefox scrolls: that of its standard font. */
  measure() {
    const context = this.window.document.createElementNS("http://www.w3.org/1999/xhtml", "canvas").getContext("2d");
    context.font = "16px serif";
    const { fontBoundingBoxAscent, fontBoundingBoxDescent } = context.measureText("x");
    const ratio = this.window.devicePixelRatio;
    return Math.round((fontBoundingBoxAscent + fontBoundingBoxDescent) * ratio) / ratio;
  }

  /* The time of the present frame, and how long one takes. Single frames can fail. */
  count() {
    const now = this.window.document.timeline.currentTime;
    const pause = now - (this.tick ?? 0);
    if (pause > 3) {
      this.tick = now;
      if (pause < 45) {
        this.pauses = [...this.pauses.slice(-14), pause];
        this.frame = this.pauses.toSorted((one, other) => one - other)[this.pauses.length >> 1];
      }
    }
  }

  /* For each frame, with the last position that the page has reported, and its time. */
  follow(scroll, { reported }) {
    const { window, glide } = this;
    const now = window.performance.now();
    this.count();
    if (!glide) {
      this.moveTo(scroll);
      return true;
    }
    const time = reported - window.performance.timeOrigin;
    const isNew = time != this.reported && time > glide.began;
    this.reported = time;
    const passed = now - glide.end;
    if (passed > 0 && (time > glide.end + 10 || passed > TRUST.settle)) {
      this.learn(glide, scroll);
      this.stop();
      this.moveTo(scroll);
      return true;
    }
    if (!this.isTrusted) {
      this.moveTo(scroll);
      return true;
    }
    if (isNew) {
      const [one, other] = [glide.at(time - TRUST.late), glide.at(time + TRUST.early)];
      const isRight = scroll > Math.min(one, other) - TRUST.near && scroll < Math.max(one, other) + TRUST.near;
      this.misses = isRight ? 0 : this.misses + 1;
      glide.isSeen = true;
    }
    const isSilent = !glide.isSeen && now - glide.began > TRUST.silent && Math.abs(glide.at(now) - glide.first) > TRUST.near;
    if (this.misses > 2 || isSilent) {
      // Something else scrolls, for example a part of the page, or the page moves in its own way.
      this.isTrusted = false;
      this.cancel();
      this.moveTo(scroll);
      return true;
    }
    this.offset = glide.at(now - LATE * this.frame);
    return true;
  }

  /* After a movement, the real distance is known. */
  learn({ first, lines, isLimited, to }, scroll) {
    const found = lines ? (scroll - first) / lines : 0;
    const isUsual = found > 0.6 * line && found < 1.7 * line;
    if (!isLimited && isUsual) {
      line = found;
    }
    this.isTrusted = isUsual || (isLimited && Math.abs(scroll - to) < TRUST.near);
  }
}
