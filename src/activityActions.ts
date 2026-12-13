/**
 * Activity tools for the AI Copilot: the same overlay pieces the Activities
 * panel offers (src/activities.ts), so the Copilot can build a post *about a
 * workout* end-to-end — find the session, then have the site draw its numbers,
 * route, splits or PB celebration over the user's photo as ordinary, editable
 * image layers.
 */

import { editorActions, type EditorTool } from './actions';
import { addImageAsset } from './assets';
import {
  activitySummary,
  findActivity,
  getRenderer,
  listActivities,
  overlayBox,
  type Activity,
  type Fade,
  type Piece,
  type Style,
  type Tone,
} from './activities';

export interface Box {
  x?: number;
  y?: number;
  width?: number;
  height?: number;
}

async function blobToLayer(blob: Blob, name: string, box: Box): Promise<string> {
  const asset = await addImageAsset(new File([blob], `${name}.png`, { type: blob.type || 'image/png' }));
  return editorActions.addImage(asset.id, { ...box, name });
}

/** What the model gets back from a load: the pieces it can place, by id, and the style choices. */
export interface LoadedActivity {
  activityId: string;
  title: string;
  summary: string;
  pieces: { piece: string; name: string; family: string }[];
  fonts: string[];
}

export const activityActions = {
  /** Sessions on the site (activities and roundups), newest first. */
  async list(limit = 15) {
    const list = await listActivities();
    return list.slice(0, Math.max(1, Math.min(limit, 50))).map((c) => ({ activityId: c.id, title: c.title, summary: activitySummary(c), date: c.date }));
  },

  /** One session's placeable pieces (only those that render for it). */
  async load(ref: string): Promise<LoadedActivity> {
    const a = await findActivity(ref);
    const r = getRenderer();
    const [{ fonts }, pieces] = await Promise.all([r.ready(), r.pieces(a.id)]);
    return {
      activityId: a.id,
      title: a.title,
      summary: activitySummary(a),
      pieces: pieces.map((p: Piece) => ({ piece: p.id, name: p.name, family: p.fam })),
      fonts: fonts.map((f) => f.id),
    };
  },

  /** Have the site draw one piece in a style and place it. Returns the new layer id. */
  async addOverlay(ref: string, piece: string, style: Style = {}, box: Box = {}): Promise<string> {
    const a: Activity = await findActivity(ref);
    const r = getRenderer();
    const pieces = await r.pieces(a.id);
    const p = pieces.find((x) => x.id === piece);
    if (!p) throw new Error(`No piece "${piece}" for ${a.id}. Available: ${pieces.map((x) => x.id).join(', ')}.`);
    const img = await r.render(a.id, p.id, style);
    const { design } = editorActions.getState();
    const placed = { ...overlayBox(img, design.width, design.height), ...box };
    return blobToLayer(img.blob, `${a.title} · ${p.name}`, placed);
  },
};

/* --------------------------------------------------------------------------
 * Tool registry (same shape as EDITOR_TOOLS)
 * ------------------------------------------------------------------------ */

const str = (description: string) => ({ type: 'string' as const, description });
const num = (description: string) => ({ type: 'number' as const, description });
const boxProps = {
  x: num('Left edge in canvas px.'),
  y: num('Top edge in canvas px.'),
  width: num('Width in canvas px.'),
  height: num('Height in canvas px.'),
};

export const ACTIVITY_TOOLS: EditorTool[] = [
  {
    name: 'activity_list',
    description:
      "List the user's sessions on james.ripixel.co.uk/life (workouts, races, and weekly/monthly roundups), newest first, with ids and one-line summaries.",
    parameters: {
      type: 'object',
      properties: { limit: num('How many (default 15, max 50).') },
    },
    run: (a) => activityActions.list(a.limit as number | undefined),
  },
  {
    name: 'activity_load',
    description:
      'Load one session (id from activity_list, its slug, or its james.ripixel.co.uk/life page URL) and return the transparent overlay pieces the site can draw for it, by id and family (words, numbers, pb, stamps, charts, runs, strength, hyrox, classes, roundups), plus the font ids.',
    parameters: {
      type: 'object',
      properties: { activity: str('Activity id, slug or page URL.') },
      required: ['activity'],
    },
    run: (a) => activityActions.load(a.activity as string),
  },
  {
    name: 'activity_add_overlay',
    description:
      'Have the site draw one transparent overlay piece and place it on the active page as an image layer. Tone "light" (white with a shadow) suits most photos, "dark" (ink with a white halo) bright ones; fade "glow" or "band" puts a soft shade behind it so it reads on busy photos. Centred at its natural size unless you pass a box. Returns the layer id; refine with place_image. These are real numbers drawn by the site: never redraw them as text.',
    parameters: {
      type: 'object',
      properties: {
        activity: str('Activity id, slug or page URL.'),
        piece: str('A piece id from activity_load.'),
        tone: { type: 'string', description: 'light | dark (default light).', enum: ['light', 'dark'] },
        font: str('A font id from activity_load (default the first, "zine").'),
        fade: { type: 'string', description: 'none | glow | band (default none).', enum: ['none', 'glow', 'band'] },
        ...boxProps,
      },
      required: ['activity', 'piece'],
    },
    run: (a) => {
      const { activity, piece, tone, font, fade, ...box } = a;
      return activityActions.addOverlay(
        activity as string,
        piece as string,
        { tone: (tone as Tone) ?? 'light', font: font as string | undefined, fade: (fade as Fade) ?? 'none' },
        box as Box,
      );
    },
  },
];
