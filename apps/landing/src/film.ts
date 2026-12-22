/**
 * The opening film, drawn to a canvas.
 *
 * Scrolling picks rendered pictures, so it can stop anywhere and run backwards. The button plays the same shot
 * as a 60 fps video through the same canvas and moves the page along with it, so either can take over from the other.
 * Without any of it (reduced motion, data saver, no JavaScript) the page shows stills instead.
 */
import { filmTime, progressAt } from './pace';

interface Cut {
  dir: string;
  count: number;
  width: number;
  height: number;
  /** Which part of the frame to keep when the window crops it, at the start and at the end (0 to 1). */
  focusX: [number, number];
  focusY: [number, number];
}

// Keep the counts in step with scene/encode.py.
const CUTS: Record<'wide' | 'tall', Cut> = {
  wide: { dir: 'wide', count: 271, width: 1600, height: 900, focusX: [1, 0.72], focusY: [0.5, 0.5] },
  tall: { dir: 'tall', count: 181, width: 800, height: 1640, focusX: [0.5, 0.5], focusY: [1, 0.3] },
};

/** The video covers the whole film: 541 frames at 60 a second. */
const VIDEO_SECONDS = 540 / 60;
/** Where the button leaves you: the book facing you, its shelf on the sign. */
const LAST_STOP = 0.93;
/** How long the picture takes to catch up with the scroll position, whatever the screen's refresh rate. */
const CATCH_UP_MS = 110;

const clamp = (x: number) => Math.min(1, Math.max(0, x));
const ease = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

export function startFilm(section: HTMLElement) {
  const canvas = section.querySelector('canvas')!;
  const ctx = canvas.getContext('2d', { alpha: false })!;
  const hero = section.querySelector<HTMLElement>('.hero')!;
  const cover = section.querySelector<HTMLElement>('.cover')!;
  const signs = [...section.querySelectorAll<HTMLElement>('.sign')].map((el) => ({
    el,
    from: Number(el.dataset.from),
    to: Number(el.dataset.to),
  }));
  const shape = matchMedia('(min-aspect-ratio: 1/1)');
  const ground = getComputedStyle(document.documentElement).getPropertyValue('--ground').trim();

  let cut = CUTS.tall;
  let frames: (HTMLImageElement | undefined)[] = [];
  let loading = 0;
  let shown = -1; // film time on screen
  let drawn = '';
  let ticking = false;
  let last = 0;
  let video: HTMLVideoElement | undefined;
  let playing = false;

  function load() {
    const mine = ++loading;
    const { dir, count } = (cut = shape.matches ? CUTS.wide : CUTS.tall);
    frames = new Array(count);
    drawn = '';
    stop();
    video = undefined;
    // Every 16th picture first, then the gaps, so an early scroll already has the whole journey.
    const order = new Set([0, count - 1]);
    for (let step = 16; step >= 1; step /= 2) for (let i = 0; i < count; i += step) order.add(i);
    const queue = order.values();
    const one = async (): Promise<void> => {
      const { value: i, done } = queue.next();
      if (done || mine !== loading) return;
      const img = new Image();
      img.src = `/film/${dir}/${String(i).padStart(3, '0')}.avif`;
      try {
        await img.decode();
        if (mine !== loading) return;
        frames[i] = img;
        wake();
      } catch {
        // A missing picture is skipped; the nearest one stands in.
      }
      return one();
    };
    for (let k = 0; k < 6; k++) void one();
  }

  function nearest(i: number): number {
    for (let d = 0; d < frames.length; d++) {
      if (frames[i - d]) return i - d;
      if (frames[i + d]) return i + d;
    }
    return -1;
  }

  function draw(f: number) {
    let picture: CanvasImageSource;
    if (playing) {
      picture = video!;
      drawn = '';
    } else {
      const i = nearest(Math.round(f * (cut.count - 1)));
      if (i < 0) return;
      const key = `${cut.dir}${i}/${f.toFixed(4)}`;
      if (key === drawn) return;
      drawn = key;
      picture = frames[i]!;
    }
    const { width: vw, height: vh } = canvas;
    // The plan is shown whole on plain ground; the film then grows to fill the window.
    const whole = Math.min(vw / cut.width, vh / cut.height);
    const full = Math.max(vw / cut.width, vh / cut.height);
    const scale = whole * (full / whole) ** ease(0, 0.09, f);
    const [w, h] = [cut.width * scale, cut.height * scale];
    const at = ease(0.05, 0.8, f);
    const x = (vw - w) * (cut.focusX[0] + (cut.focusX[1] - cut.focusX[0]) * at);
    const y = (vh - h) * (cut.focusY[0] + (cut.focusY[1] - cut.focusY[0]) * at);
    ctx.fillStyle = ground;
    ctx.fillRect(0, 0, vw, vh);
    ctx.drawImage(picture, x, y, w, h);
    section.classList.add('playing');
  }

  const run = () => section.offsetHeight - innerHeight;
  const scrolled = () => clamp((scrollY - section.offsetTop) / run());

  function tick(now: number) {
    const goal = playing ? Math.min(LAST_STOP, video!.currentTime / VIDEO_SECONDS) : filmTime(scrolled());
    const gap = goal - shown;
    const pull = 1 - Math.exp(-Math.min(100, now - last) / CATCH_UP_MS);
    last = now;
    shown = playing || shown < 0 || Math.abs(gap) < 0.0004 ? goal : shown + gap * pull;
    draw(shown);
    if (playing) {
      scrollTo({ top: section.offsetTop + progressAt(shown) * run(), behavior: 'instant' });
      if (shown >= LAST_STOP) stop();
    }
    const gone = ease(0.02, 0.075, shown);
    hero.style.opacity = String(1 - gone);
    hero.inert = gone > 0.9;
    for (const s of signs) s.el.classList.toggle('on', shown >= s.from && shown <= s.to);
    cover.style.opacity = String(ease(0.962, 0.998, shown));
    ticking = playing || shown !== goal;
    if (ticking) requestAnimationFrame(tick);
  }

  function wake() {
    if (ticking) return;
    ticking = true;
    last = performance.now();
    requestAnimationFrame(tick);
  }

  function size() {
    const dpr = Math.min(devicePixelRatio || 1, 2);
    const [w, h] = [Math.round(canvas.clientWidth * dpr), Math.round(canvas.clientHeight * dpr)];
    if (canvas.width === w && canvas.height === h) return;
    canvas.width = w; // setting a size also wipes the canvas, so the picture must be drawn again
    canvas.height = h;
    drawn = '';
    wake();
  }

  /** Fetches the video. Called when the button is about to be used, so nobody else pays for it. */
  function ready(): HTMLVideoElement {
    if (!video) {
      video = document.createElement('video');
      video.muted = video.playsInline = true;
      video.preload = 'auto';
      video.src = `/film/${cut.dir}.mp4`;
    }
    return video;
  }

  const takeOver = ['wheel', 'touchstart', 'keydown', 'pointerdown'] as const;

  function stop() {
    if (!playing) return;
    playing = false;
    video?.pause();
    takeOver.forEach((e) => removeEventListener(e, stop));
    wake();
  }

  async function play() {
    if (playing) return;
    const v = ready();
    v.currentTime = 0;
    try {
      await v.play();
    } catch {
      // No video here: scroll there instead, picture by picture.
      scrollTo({ top: section.offsetTop + progressAt(LAST_STOP) * run(), behavior: 'smooth' });
      return;
    }
    playing = true;
    takeOver.forEach((e) => addEventListener(e, stop, { passive: true }));
    wake();
  }

  document.documentElement.classList.add('has-film');
  new ResizeObserver(size).observe(canvas);
  shape.addEventListener('change', load);
  addEventListener('scroll', wake, { passive: true });
  size();
  load();
  return { play, ready };
}
