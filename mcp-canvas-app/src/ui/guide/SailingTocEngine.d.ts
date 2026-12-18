/**
 * SailingTocEngine.d.ts — 帆船滚动目录引擎的类型声明。
 */

export type SailingTocMode = "guide" | "demo";

export interface SpringState {
  y: number;
  v: number;
}

export interface SpringResult extends SpringState {
  settled: boolean;
}

export interface ScrollSpeedResult {
  rawSpeed: number;
  scrollSpeed: number;
}

export interface Attitude {
  roll: number;
  yaw: number;
}

export interface RippleState {
  p: number;
  rx: number;
  ry: number;
  opacity: number;
}

export interface SailingTocBlock {
  type: "p" | "ol" | "ul" | "demo";
  text?: string;
  items?: string[];
  kind?: "drop" | "pen" | "folder" | "pull" | "search" | "sheet" | "card";
  title?: string;
  hint?: string;
}

export interface SailingTocSection {
  id?: string;
  title: string;
  heading?: string;
  blocks?: Array<SailingTocBlock | string>;
  paragraphs?: string[];
  numbered?: string[];
  bullets?: string[];
  body?: string;
}

export interface SailingTocEngineOptions {
  mode?: SailingTocMode;
  height?: number | string;
  reducedMotion?: boolean;
  initialSection?: number | string;
  sections?: SailingTocSection[] | null;
  onClose?: (() => void) | null;
  onModeChange?: ((mode: SailingTocMode) => void) | null;
}

export const DESIGN_WIDTH: number;
export const DESIGN_HEIGHT: number;
export const ROUTE_LOCAL_X: number;
export const ROUTE_TOP: number;
export const ROUTE_BOTTOM: number;
export const BOAT_MIN_Y: number;
export const BOAT_MAX_Y: number;
export const DEMO_INITIAL_INDEX: number;
export const SECTION_ANCHOR_Y: number;
export const SAILBOAT_VIEWBOX: string;
export const SAILBOAT_SIZE: number;
export const SAILBOAT_PATHS: readonly string[];
export const SAILBOAT_STROKE_ONLY: readonly number[];
export const GUIDE_SECTIONS: readonly SailingTocSection[];
export const DEMO_SECTIONS: readonly SailingTocSection[];

export function clamp(value: number, min: number, max: number): number;
export function easeInOutCubic(t: number): number;
export function jumpDuration(dist: number): number;
export function springStep(state: Partial<SpringState> | null | undefined, targetY: number, dt: number): SpringResult;
export function scrollSpeedStep(prevScrollTop: number, scrollTop: number, dt: number, prevSpeed: number): ScrollSpeedResult;
export function attitudeTargets(v: number, scrollSpeed: number, phase: number): Attitude;
export function attitudeStep(
  current: Partial<Attitude> | null | undefined,
  v: number,
  scrollSpeed: number,
  phase: number,
  dt: number,
  reducedMotion?: boolean,
): Attitude & { target: Attitude };
export function boatCenterY(y: number, phase: number): number;
export function waterRipple(phase: number, index: number): RippleState;
export function buildRoutePath(c: number): string;

export class SailingTocEngine {
  constructor(container: Element, options?: SailingTocEngineOptions);
  readonly root: HTMLElement | null;
  readonly scrollEl: HTMLElement | null;
  mode: SailingTocMode;
  reducedMotion: boolean;
  destroyed: boolean;
  abortJump(): void;
  jumpToSection(index: number): void;
  setMode(mode: SailingTocMode): void;
  destroy(): void;
}

export default SailingTocEngine;