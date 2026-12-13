/**
 * Activities from James's site. james.ripixel.co.uk/life ships a small JSON per
 * activity and roundup (/life/studio-data) and an overlay *studio* that draws
 * ~115 transparent pieces from it — the title, big numbers, PB celebrations,
 * route, splits, Hyrox legs, top sets, roundup charts… in 7 font pairs, light
 * or dark, with an optional glow or edge-band fade (the way Strava's and
 * ROXFIT's overlays work). This module lists the sessions and asks the site to
 * draw a piece, then places it on the canvas as an ordinary image layer.
 *
 * The drawing stays on the site: a hidden iframe on /life/studio-render answers
 * postMessage requests ("which pieces does this session have?", "draw this one")
 * with PNG data URLs, so the piece library lives in one place and the canvas
 * stays exportable. The session list is fetched directly
 * (/life/studio-data/** is served with `Access-Control-Allow-Origin: *`).
 */

/** The site; `VITE_STUDIO_SITE` points a local build at a local copy of it. */
export const SITE: string = (import.meta.env?.VITE_STUDIO_SITE as string | undefined) || 'https://james.ripixel.co.uk';
export const INDEX_URL = `${SITE}/life/studio-data/index.json`;
export const RENDER_URL = `${SITE}/life/studio-render`;

export type Tone = 'light' | 'dark';
export type Fade = 'none' | 'glow' | 'band';

/** One session in the site's index: "a:<slug>" for an activity, "r:<key>" for a roundup. */
export interface Activity {
  id: string;
  title: string;
  /** "PARKRUN · 5K", "HYROX · RACE"… the site's kicker line. */
  kick: string;
  date: string;
  type: string;
  /** The session's lead photo, when it has one. */
  photo: string;
  race: boolean;
  pb: boolean;
}

export interface Piece {
  id: string;
  name: string;
  /** Family id: words, numbers, pb, stamps, charts, runs, strength, hyrox, classes, roundups. */
  fam: string;
  wide: boolean;
}

export interface Font {
  id: string;
  name: string;
}
export interface Family {
  id: string;
  name: string;
}

export interface Style {
  font?: string;
  tone?: Tone;
  fade?: Fade;
  /** Fade strength 0–100 (default 60). */
  str?: number;
}

export interface Rendered {
  blob: Blob;
  /** The PNG's own size: 1080 wide, with room around the piece for the fade. */
  w: number;
  h: number;
}

/** What draws the pieces: the site's renderer in an iframe (tests swap in a fake). */
export interface Renderer {
  ready(): Promise<{ fonts: Font[]; families: Family[] }>;
  pieces(id: string): Promise<Piece[]>;
  render(id: string, piece: string, style: Style): Promise<Rendered>;
}

/* --------------------------------------------------------------------------
 * The session list
 * ------------------------------------------------------------------------ */

let cached: Promise<Activity[]> | null = null;

/** Forget the cached list (tests, or a manual refresh). */
export function clearActivityCache(): void {
  cached = null;
}

function asActivity(c: unknown): Activity | null {
  const o = (c ?? {}) as Record<string, unknown>;
  if (typeof o.id !== 'string' || !/^[ar]:/.test(o.id) || typeof o.title !== 'string') return null;
  return {
    id: o.id,
    title: o.title,
    kick: typeof o.kick === 'string' ? o.kick : '',
    date: typeof o.date === 'string' ? o.date : '',
    type: typeof o.type === 'string' ? o.type : '',
    photo: typeof o.photo === 'string' ? new URL(o.photo, SITE).href : '',
    race: !!o.race,
    pb: !!o.pb,
  };
}

/** Every session on the site, newest first (fetched once per page load). */
export function listActivities(fetchImpl: typeof fetch = fetch): Promise<Activity[]> {
  if (!cached) {
    cached = (async () => {
      const res = await fetchImpl(INDEX_URL);
      if (!res.ok) throw new Error(`The site returned ${res.status} for its activity list.`);
      const data = (await res.json()) as { items?: unknown[] };
      return (data.items ?? []).map(asActivity).filter((c): c is Activity => !!c);
    })();
    cached.catch(() => {
      cached = null;
    });
  }
  return cached;
}

/**
 * Find one session by its id ("a:slug" / "r:key"), its slug or key, or its page
 * URL on the site (/life/activity/<slug>, /life/roundup/<key>, or a /life/studio?a= link).
 */
export async function findActivity(ref: string, fetchImpl?: typeof fetch): Promise<Activity> {
  const s = ref.trim();
  const list = await listActivities(fetchImpl);
  let want = [s, `a:${s}`, `r:${s}`];
  if (/^https?:\/\//i.test(s)) {
    try {
      const u = new URL(s);
      const a = u.searchParams.get('a');
      const last = u.pathname.replace(/\.html$/, '').replace(/\/+$/, '').split('/').filter(Boolean).pop() ?? '';
      want = a ? [a] : [`a:${last}`, `r:${last}`];
    } catch {
      /* not a URL after all */
    }
  }
  const hit = list.find((c) => want.includes(c.id));
  if (!hit) throw new Error(`No activity "${ref}" on the site. Call activity_list for the recent ones.`);
  return hit;
}

/** "Parkrun · 5K · 14 Nov · PB" — a short line for a picker row. */
export function activitySummary(c: Activity): string {
  const parts: string[] = [];
  if (c.kick) parts.push(c.kick.charAt(0) + c.kick.slice(1).toLowerCase());
  const dt = new Date(c.date);
  if (!Number.isNaN(dt.getTime())) parts.push(dt.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }));
  if (c.pb) parts.push('PB');
  else if (c.race && !/race/i.test(c.kick)) parts.push('race');
  return parts.join(' · ');
}

/**
 * Where a rendered piece lands on a canvas of `cw`×`ch`: it keeps the size it
 * was drawn at relative to a 1080-wide post, capped at 90% of the canvas, centred.
 */
export function overlayBox(o: { w: number; h: number }, cw: number, ch: number) {
  const w0 = o.w || 1080;
  const h0 = o.h || 1080;
  const scale = Math.min(cw / 1080, (cw * 0.9) / w0, (ch * 0.9) / h0);
  const width = Math.round(w0 * scale);
  const height = Math.round(h0 * scale);
  return { x: Math.round((cw - width) / 2), y: Math.round((ch - height) / 2), width, height };
}

/* --------------------------------------------------------------------------
 * The renderer: the site's /life/studio-render in a hidden iframe
 * ------------------------------------------------------------------------ */

const NS = 'ripixel-studio';

async function dataUrlToBlob(url: string): Promise<Blob> {
  const [head, body] = url.split(',', 2);
  const mime = /data:([^;,]+)/.exec(head)?.[1] ?? 'image/png';
  const bin = atob(body ?? '');
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

export function iframeRenderer(src = RENDER_URL, timeoutMs = 30000): Renderer {
  let frame: HTMLIFrameElement | null = null;
  let readyP: Promise<{ fonts: Font[]; families: Family[] }> | null = null;
  let seq = 0;
  const waiting = new Map<number, { ok: (v: Record<string, unknown>) => void; fail: (e: Error) => void }>();
  const origin = new URL(src).origin;

  function boot() {
    if (readyP) return readyP;
    readyP = new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        readyP = null;
        frame?.remove();
        frame = null;
        reject(new Error('The site\'s overlay renderer did not load.'));
      }, timeoutMs);
      window.addEventListener('message', (e: MessageEvent) => {
        const m = e.data as Record<string, unknown> | null;
        if (e.origin !== origin || !m || m.ns !== NS) return;
        if (m.op === 'ready') {
          clearTimeout(timer);
          resolve({ fonts: (m.fonts as Font[]) ?? [], families: (m.families as Family[]) ?? [] });
          return;
        }
        const w = waiting.get(m.req as number);
        if (!w) return;
        waiting.delete(m.req as number);
        if (m.ok) w.ok(m);
        else w.fail(new Error(String(m.error ?? 'The renderer failed.')));
      });
      frame = document.createElement('iframe');
      frame.src = src;
      frame.title = 'Overlay renderer';
      frame.setAttribute('aria-hidden', 'true');
      frame.tabIndex = -1;
      // One pixel at 1% opacity, on screen. Chrome stops painting (and requestAnimationFrame, which
      // the PNG export waits on) in a cross-site iframe off screen, and drops one at opacity 0 to
      // one frame a second: measured 2026-12-13, ~1 s a PNG at opacity 0, ~80 ms at 0.01.
      frame.style.cssText = 'position:fixed;left:0;top:0;width:1px;height:1px;border:0;opacity:0.01;pointer-events:none;';
      document.body.appendChild(frame);
    });
    readyP.catch(() => {
      readyP = null;
    });
    return readyP;
  }

  async function ask(op: string, args: Record<string, unknown>): Promise<Record<string, unknown>> {
    await boot();
    const req = ++seq;
    return new Promise((ok, fail) => {
      const timer = setTimeout(() => {
        waiting.delete(req);
        fail(new Error('The site\'s overlay renderer timed out.'));
      }, timeoutMs);
      waiting.set(req, {
        ok: (v) => (clearTimeout(timer), ok(v)),
        fail: (e) => (clearTimeout(timer), fail(e)),
      });
      frame!.contentWindow!.postMessage({ ns: NS, req, op, ...args }, origin);
    });
  }

  return {
    ready: boot,
    async pieces(id) {
      const r = await ask('pieces', { id });
      return (r.pieces as Piece[]) ?? [];
    },
    async render(id, piece, style) {
      const r = await ask('render', { id, piece, ...style });
      return { blob: await dataUrlToBlob(String(r.png)), w: Number(r.w) || 1080, h: Number(r.h) || 1080 };
    },
  };
}

let renderer: Renderer | null = null;

/** The renderer in use (the site's iframe unless a test set one). */
export function getRenderer(): Renderer {
  if (!renderer) renderer = iframeRenderer();
  return renderer;
}

/** Swap the renderer (tests); null goes back to the site's iframe. */
export function setRenderer(r: Renderer | null): void {
  renderer = r;
}
