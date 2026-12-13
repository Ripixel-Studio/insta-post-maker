import { useEffect, useRef, useState } from 'react';
import { useEditor } from '../store';
import { addImageAsset } from '../assets';
import {
  activitySummary,
  getRenderer,
  listActivities,
  overlayBox,
  type Activity,
  type Fade,
  type Family,
  type Font,
  type Piece,
  type Rendered,
  type Tone,
} from '../activities';

/** Checkerboards that show off a transparent overlay in each tone. */
const CHECKER: Record<Tone, string> = {
  light: 'repeating-conic-gradient(#3b4540 0 25%, #4a5650 0 50%) 0 0 / 16px 16px',
  dark: 'repeating-conic-gradient(#e8e4da 0 25%, #f6f3ec 0 50%) 0 0 / 16px 16px',
};

const FADES: { id: Fade; label: string; title: string }[] = [
  { id: 'none', label: 'None', title: 'Just the piece' },
  { id: 'glow', label: 'Glow', title: 'A soft shade behind the piece' },
  { id: 'band', label: 'Edge band', title: 'A shade from the edge of the photo' },
];

interface Thumb extends Rendered {
  url: string;
}

export function ActivityImport() {
  const addImageLayer = useEditor((s) => s.addImageLayer);
  const updateLayer = useEditor((s) => s.updateLayer);
  const design = useEditor((s) => s.design);

  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [list, setList] = useState<Activity[] | null>(null);
  const [query, setQuery] = useState('');
  const [act, setAct] = useState<Activity | null>(null);
  const [pieces, setPieces] = useState<Piece[] | null>(null);
  const [fonts, setFonts] = useState<Font[]>([]);
  const [families, setFamilies] = useState<Family[]>([]);
  const [fam, setFam] = useState<string>('');
  const [font, setFont] = useState('zine');
  const [tone, setTone] = useState<Tone>('light');
  const [fade, setFade] = useState<Fade>('none');
  const [thumbs, setThumbs] = useState<Record<string, Thumb>>({});
  const cache = useRef(new Map<string, Thumb>());

  const keyOf = (p: string) => `${act?.id}|${p}|${font}|${tone}|${fade}`;

  async function show() {
    setOpen(true);
    if (list) return;
    setError(null);
    setLoading(true);
    try {
      const [items, meta] = await Promise.all([listActivities(), getRenderer().ready()]);
      setList(items);
      setFonts(meta.fonts);
      setFamilies(meta.families);
    } catch (err) {
      console.error(err);
      setError('Could not load your activities from james.ripixel.co.uk.');
    } finally {
      setLoading(false);
    }
  }

  async function pick(a: Activity) {
    setAct(a);
    setPieces(null);
    setError(null);
    try {
      const ps = await getRenderer().pieces(a.id);
      setPieces(ps);
      setFam(ps[0]?.fam ?? '');
    } catch (err) {
      console.error(err);
      setError(`Could not load the pieces for "${a.title}".`);
    }
  }

  const shown = (pieces ?? []).filter((p) => p.fam === fam);

  // Thumbnails for the family on show, drawn by the site one at a time; a style change starts again.
  useEffect(() => {
    if (!act || !shown.length) return;
    let live = true;
    (async () => {
      for (const p of shown) {
        if (!live) return;
        const k = keyOf(p.id);
        if (cache.current.has(k)) continue;
        try {
          const r = await getRenderer().render(act.id, p.id, { font, tone, fade });
          const t = { ...r, url: URL.createObjectURL(r.blob) };
          cache.current.set(k, t);
          if (live) setThumbs((m) => ({ ...m, [k]: t }));
        } catch (err) {
          console.error(err);
        }
      }
    })();
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [act?.id, fam, font, tone, fade, pieces]);

  async function place(p: Piece) {
    if (!act) return;
    const k = keyOf(p.id);
    setBusy(k);
    setError(null);
    try {
      const img = cache.current.get(k) ?? (await getRenderer().render(act.id, p.id, { font, tone, fade }));
      const name = `${act.title} · ${p.name}`;
      const asset = await addImageAsset(new File([img.blob], `${name}.png`, { type: 'image/png' }));
      const id = addImageLayer(asset.id);
      updateLayer(id, { ...overlayBox(img, design.width, design.height), name });
    } catch (err) {
      console.error(err);
      setError(`Could not add "${p.name}".`);
    } finally {
      setBusy(null);
    }
  }

  const chip = (on: boolean) =>
    `rounded-md px-2 py-1 text-xs font-semibold ${on ? 'bg-violet-500 text-white' : 'bg-white/5 text-zinc-300 hover:bg-white/10'}`;
  const q = query.trim().toLowerCase();
  const rows = (list ?? []).filter((c) => !q || c.title.toLowerCase().includes(q) || c.kick.toLowerCase().includes(q)).slice(0, 80);
  const famCount = (id: string) => (pieces ?? []).filter((p) => p.fam === id).length;

  return (
    <>
      <button
        className="rounded-md bg-white/5 px-3 py-1.5 text-sm font-semibold text-zinc-100 hover:bg-white/10"
        onClick={show}
        title="Lay your activity's stats, route and charts over a photo"
      >
        ⚡ Activities
      </button>

      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4" onClick={() => setOpen(false)}>
          <div
            className="flex max-h-[85vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-white/10 bg-[#1b1d22] shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-white/10 px-4 py-3">
              <h2 className="truncate text-base font-semibold text-white">{act ? act.title : 'Your activities'}</h2>
              <button className="text-zinc-400 hover:text-white" onClick={() => setOpen(false)} aria-label="Close">✕</button>
            </div>

            <div className="flex flex-col gap-3 overflow-y-auto p-4">
              {loading && <p className="text-sm text-zinc-400">Loading…</p>}
              {error && <p className="text-sm text-amber-400">{error}</p>}

              {!act && list && (
                <>
                  <input
                    className="rounded-md bg-white/5 px-3 py-2 text-sm text-white placeholder:text-zinc-500"
                    placeholder="Search: parkrun, Hyrox, November…"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                  />
                  {rows.length === 0 && <p className="text-sm text-zinc-400">Nothing matches.</p>}
                  <div className="flex flex-col gap-1">
                    {rows.map((c) => (
                      <button
                        key={c.id}
                        className="flex items-center gap-3 rounded-md bg-white/5 px-2 py-2 text-left text-sm hover:bg-white/10"
                        onClick={() => void pick(c)}
                      >
                        {c.photo ? (
                          <img src={c.photo} alt="" className="h-12 w-9 rounded object-cover" loading="lazy" />
                        ) : (
                          <span className="h-12 w-9 rounded bg-white/5" />
                        )}
                        <span className="min-w-0">
                          <span className="block truncate font-semibold text-white">{c.title}</span>
                          <span className="block truncate text-xs text-zinc-400">{activitySummary(c)}</span>
                        </span>
                      </button>
                    ))}
                  </div>
                </>
              )}

              {act && (
                <div className="flex flex-col gap-3">
                  <button className="self-start text-xs text-violet-300 hover:underline" onClick={() => setAct(null)}>
                    ← All activities
                  </button>
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      className="rounded-md bg-white/5 px-2 py-1 text-xs font-semibold text-zinc-200"
                      value={font}
                      onChange={(e) => setFont(e.target.value)}
                      aria-label="Font"
                    >
                      {fonts.map((f) => (
                        <option key={f.id} value={f.id}>{f.name}</option>
                      ))}
                    </select>
                    <button className={chip(tone === 'light')} onClick={() => setTone('light')} title="White with a shadow: most photos">Light</button>
                    <button className={chip(tone === 'dark')} onClick={() => setTone('dark')} title="Ink with a white halo: bright photos">Dark</button>
                    <span className="ml-1 text-[10px] uppercase tracking-wide text-zinc-500">Fade</span>
                    {FADES.map((f) => (
                      <button key={f.id} className={chip(fade === f.id)} onClick={() => setFade(f.id)} title={f.title}>{f.label}</button>
                    ))}
                  </div>
                  {!pieces && !error && <p className="text-sm text-zinc-400">Loading pieces…</p>}
                  {pieces && (
                    <div className="flex flex-wrap gap-1">
                      {families.filter((f) => famCount(f.id) > 0).map((f) => (
                        <button key={f.id} className={chip(fam === f.id)} onClick={() => setFam(f.id)}>
                          {f.name} <span className="opacity-60">{famCount(f.id)}</span>
                        </button>
                      ))}
                    </div>
                  )}
                  <p className="text-xs text-zinc-400">Transparent overlays drawn by your site: tap one to lay it over your photo.</p>
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                    {shown.map((p) => {
                      const k = keyOf(p.id);
                      const t = thumbs[k];
                      return (
                        <button
                          key={p.id}
                          className="flex flex-col overflow-hidden rounded-md border border-white/10 text-left hover:border-violet-400 disabled:opacity-50"
                          onClick={() => void place(p)}
                          disabled={busy === k}
                        >
                          <span className="flex h-28 items-center justify-center p-2" style={{ background: CHECKER[tone] }}>
                            {t ? (
                              <img src={t.url} alt="" className="max-h-full max-w-full object-contain" />
                            ) : (
                              <span className="text-xs text-zinc-500">drawing…</span>
                            )}
                          </span>
                          <span className="bg-white/5 px-2 py-1 text-xs font-semibold text-zinc-200">
                            {busy === k ? 'Adding…' : p.name}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
