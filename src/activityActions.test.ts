import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./assets', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./assets')>();
  const asset = { id: 'asset_ov', url: 'blob:x', width: 1080, height: 800 };
  return { ...actual, addImageAsset: vi.fn(async () => asset), getAsset: vi.fn(() => asset) };
});

import { activityActions, ACTIVITY_TOOLS } from './activityActions';
import {
  activitySummary,
  clearActivityCache,
  findActivity,
  INDEX_URL,
  listActivities,
  overlayBox,
  setRenderer,
  type Renderer,
  type Style,
} from './activities';
import { editorActions } from './actions';
import { buildCopilotTools, runCopilotTool, executeEditorTool } from './ai/copilot';
import { useEditor, emptyDesign } from './store';
import { DEFAULT_PRESET } from './presets';

const SITE = 'https://james.ripixel.co.uk';

/** The site's /life/studio-data/index.json, trimmed. */
const INDEX = {
  v: 1,
  items: [
    { id: 'a:newark-parkrun-46-2026-12-05', title: 'Newark parkrun (#46)', kick: 'PARKRUN · 5K', date: '2026-12-05T09:00:00Z', type: 'parkrun', photo: '/life/photos/n.jpg', race: false, pb: true },
    { id: 'r:month-11-2026', title: 'November', kick: 'MONTHLY ROUNDUP', date: '2026-11-30T00:00:00Z', type: 'roundup', race: false, pb: false },
    { nope: true },
  ],
};

function site() {
  const calls: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    calls.push(String(url));
    if (String(url) === INDEX_URL) return new Response(JSON.stringify(INDEX), { status: 200 });
    return new Response('', { status: 404 });
  }));
  return calls;
}

/** A fake of the site's iframe renderer. */
function fakeRenderer() {
  const renders: { id: string; piece: string; style: Style }[] = [];
  const r: Renderer = {
    ready: async () => ({ fonts: [{ id: 'zine', name: 'Zine' }, { id: 'sport', name: 'Sport' }], families: [{ id: 'words', name: 'Words' }] }),
    pieces: async (id) =>
      id.startsWith('a:')
        ? [
            { id: 'words-title-alone', name: 'Title alone', fam: 'words', wide: false },
            { id: 'pb-medal', name: 'Medal', fam: 'pb', wide: false },
          ]
        : [{ id: 'roundups-calendar', name: 'Calendar', fam: 'roundups', wide: true }],
    render: async (id, piece, style) => {
      renders.push({ id, piece, style });
      return { blob: new Blob(['png'], { type: 'image/png' }), w: 1080, h: 600 };
    },
  };
  setRenderer(r);
  return renders;
}

beforeEach(() => {
  useEditor.getState().loadDesign(emptyDesign(DEFAULT_PRESET));
  clearActivityCache();
});
afterEach(() => {
  vi.unstubAllGlobals();
  setRenderer(null);
});

describe('the site index', () => {
  it('lists every session, fetched once, dropping malformed rows', async () => {
    const calls = site();
    const list = await listActivities();
    expect(list.map((c) => c.id)).toEqual(['a:newark-parkrun-46-2026-12-05', 'r:month-11-2026']);
    expect(list[0].photo).toBe(`${SITE}/life/photos/n.jpg`);
    await listActivities();
    expect(calls.filter((u) => u === INDEX_URL)).toHaveLength(1);
  });

  it('finds a session by id, slug, key or page URL', async () => {
    site();
    for (const ref of [
      'a:newark-parkrun-46-2026-12-05',
      'newark-parkrun-46-2026-12-05',
      `${SITE}/life/activity/newark-parkrun-46-2026-12-05`,
      `${SITE}/life/studio?a=a:newark-parkrun-46-2026-12-05`,
    ]) {
      expect((await findActivity(ref)).title).toBe('Newark parkrun (#46)');
    }
    expect((await findActivity(`${SITE}/life/roundup/month-11-2026`)).id).toBe('r:month-11-2026');
    await expect(findActivity('nope')).rejects.toThrow(/activity_list/);
  });

  it('summarises a row', async () => {
    site();
    expect(activitySummary((await listActivities())[0])).toMatch(/^Parkrun · 5k · .*Dec.* · PB$/);
  });

  it('a piece keeps its 1080-relative size, centred, never wider than 90% of the canvas', () => {
    expect(overlayBox({ w: 1080, h: 600 }, 2160, 2700)).toEqual({ x: 108, y: 810, width: 1944, height: 1080 });
    expect(overlayBox({ w: 540, h: 200 }, 2160, 2700)).toEqual({ x: 540, y: 1150, width: 1080, height: 400 });
  });
});

describe('activity tools', () => {
  it('are registered with the Copilot alongside the editor tools', () => {
    const names = buildCopilotTools().map((t) => t.name);
    for (const t of ACTIVITY_TOOLS) expect(names).toContain(t.name);
    expect(names).not.toContain('activity_add_card');
  });

  it('list and load give the model ids to act on', async () => {
    site();
    fakeRenderer();
    const list = (await runCopilotTool('activity_list', {})) as { activityId: string }[];
    expect(list.map((a) => a.activityId)).toEqual(['a:newark-parkrun-46-2026-12-05', 'r:month-11-2026']);
    const loaded = await activityActions.load(list[0].activityId);
    expect(loaded.pieces.map((p) => p.piece)).toEqual(['words-title-alone', 'pb-medal']);
    expect(loaded.fonts).toEqual(['zine', 'sport']);
  });

  it('has the site draw a piece in the asked style and places it as an image layer', async () => {
    site();
    const renders = fakeRenderer();
    const id = (await runCopilotTool('activity_add_overlay', {
      activity: 'newark-parkrun-46-2026-12-05', piece: 'pb-medal', tone: 'dark', font: 'sport', fade: 'glow',
    })) as string;
    const layer = editorActions.getState().design.pages[0].layers.find((l) => l.id === id);
    expect(layer?.type).toBe('image');
    expect(layer?.name).toBe('Newark parkrun (#46) · Medal');
    expect(renders).toEqual([{ id: 'a:newark-parkrun-46-2026-12-05', piece: 'pb-medal', style: { tone: 'dark', font: 'sport', fade: 'glow' } }]);
  });

  it('honours a box', async () => {
    site();
    fakeRenderer();
    const id = await activityActions.addOverlay('r:month-11-2026', 'roundups-calendar', {}, { x: 10, y: 20, width: 300 });
    const layer = editorActions.getState().design.pages[0].layers.find((l) => l.id === id) as { x: number; y: number; width: number };
    expect([layer.x, layer.y, layer.width]).toEqual([10, 20, 300]);
  });

  it('surfaces an unknown piece to the model, listing the real ones', async () => {
    site();
    fakeRenderer();
    const res = await executeEditorTool('activity_add_overlay', { activity: 'newark-parkrun-46-2026-12-05', piece: 'zzz' });
    expect(res.isError).toBe(true);
    expect(res.content).toMatch(/Available: words-title-alone, pb-medal/);
  });

  it('validates required args like the editor tools', () => {
    expect(() => runCopilotTool('activity_add_overlay', { activity: 'x' })).toThrow(/missing required argument\(s\): piece/);
  });
});
