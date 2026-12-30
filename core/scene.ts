// A figure is rendered to a scene of simple primitives (units: points, origin top-left).
// The SVG and PDF writers both draw from the same scene, so exports match the preview.
import type { PlacedRun, FontFamily } from './text.ts';

export type PathCmd = ['M', number, number] | ['L', number, number] | ['C', number, number, number, number, number, number] | ['Z'];

export interface PathPrim {
  t: 'path';
  d: PathCmd[];
  stroke: string | null;
  fill: string | null;
  fillOpacity?: number;
  width: number;
  dash?: number[];
  cap?: 'butt' | 'round' | 'square';
  join?: 'miter' | 'round';
  clip?: boolean;
  /** Clip to this rectangle instead of the scene's own plot area */
  clipTo?: { x: number; y: number; w: number; h: number };
  /** Layer name in SVG output */
  group?: string;
}

export interface CirclePrim {
  t: 'circle';
  cx: number;
  cy: number;
  r: number;
  stroke: string | null;
  fill: string | null;
  width: number;
  clip?: boolean;
  /** Clip to this rectangle instead of the scene's own plot area */
  clipTo?: { x: number; y: number; w: number; h: number };
  group?: string;
}

export interface TextPrim {
  t: 'text';
  /** Anchor point on the baseline */
  x: number;
  y: number;
  /** Which part of the text sits at x. Runs flow one after another from there. */
  anchor: 'start' | 'middle' | 'end';
  /** Estimated width (font metrics), for layout and hit-testing */
  width: number;
  /** Rotation in degrees around (x, y); −90 for a vertical axis label */
  rot: number;
  runs: PlacedRun[];
  color: string;
  family: FontFamily;
  group?: string;
}

export type Prim = PathPrim | CirclePrim | TextPrim;

export interface Region {
  kind: 'plot' | 'x' | 'y' | 'legend' | 'title' | 'series' | 'panel';
  id?: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Scene {
  width: number;
  height: number;
  clip: { x: number; y: number; w: number; h: number };
  items: Prim[];
  regions: Region[];
  /** Problems found while drawing (missing columns, bad fits, values ≤ 0 on a log axis …) */
  warnings: { en: string; zh: string }[];
  /** Groups of a mean or box plot, and the test between them */
  groups: { name: string; n: number; mean: number; sd: number | null; sem: number | null; median: number }[];
  comparison: import('./compare.ts').Comparison | null;
  /** Names of the two factors, when groups stand side by side */
  factors?: [string, string];
  fits: { seriesId: string; label: string; result: import('./fit.ts').FitResult }[];
}

export const MM = 72 / 25.4;

export const FONT_STACK: Record<FontFamily, string> = {
  sans: "Arial, Helvetica, 'Liberation Sans', 'PingFang SC', 'Microsoft YaHei', 'Noto Sans CJK SC', sans-serif",
  serif: "'Times New Roman', Times, 'Liberation Serif', 'Songti SC', SimSun, 'Noto Serif CJK SC', serif",
};
