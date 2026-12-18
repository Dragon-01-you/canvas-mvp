/**
 * motion-runtime.ts — 帆船滚动目录的带类型动效运行时门面。
 *
 * 纯物理函数本体写在 SailingTocEngine.js 里（零 DOM 依赖，Node 可直接导入）；
 * 这里只补充类型、选项归一化与 prefers-reduced-motion 检测，
 * 让 React 包装层与外部调用方共享同一套签名。
 */

import {
  DESIGN_WIDTH,
  DESIGN_HEIGHT,
  ROUTE_LOCAL_X,
  ROUTE_TOP,
  ROUTE_BOTTOM,
  BOAT_MIN_Y,
  BOAT_MAX_Y,
  DEMO_INITIAL_INDEX,
  SECTION_ANCHOR_Y,
  SAILBOAT_VIEWBOX,
  SAILBOAT_SIZE,
  SAILBOAT_PATHS,
  SAILBOAT_STROKE_ONLY,
  GUIDE_SECTIONS,
  DEMO_SECTIONS,
  clamp,
  easeInOutCubic,
  jumpDuration,
  springStep,
  scrollSpeedStep,
  attitudeTargets,
  attitudeStep,
  boatCenterY,
  waterRipple,
  buildRoutePath,
  SailingTocEngine,
} from "./SailingTocEngine.js";

export {
  DESIGN_WIDTH,
  DESIGN_HEIGHT,
  ROUTE_LOCAL_X,
  ROUTE_TOP,
  ROUTE_BOTTOM,
  BOAT_MIN_Y,
  BOAT_MAX_Y,
  DEMO_INITIAL_INDEX,
  SECTION_ANCHOR_Y,
  SAILBOAT_VIEWBOX,
  SAILBOAT_SIZE,
  SAILBOAT_PATHS,
  SAILBOAT_STROKE_ONLY,
  GUIDE_SECTIONS,
  DEMO_SECTIONS,
  clamp,
  easeInOutCubic,
  jumpDuration,
  springStep,
  scrollSpeedStep,
  attitudeTargets,
  attitudeStep,
  boatCenterY,
  waterRipple,
  buildRoutePath,
  SailingTocEngine,
};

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

export interface SailboatPathSpec {
  d: string;
  strokeOnly: boolean;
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

export interface SailingTocOptions {
  mode?: SailingTocMode;
  height?: number | string;
  reducedMotion?: boolean;
  initialSection?: number | string;
  sections?: SailingTocSection[];
  onClose?: () => void;
  onModeChange?: (mode: SailingTocMode) => void;
}

export interface SailingTocInput {
  mode?: SailingTocMode;
  options?: SailingTocOptions;
  height?: number | string;
  reducedMotion?: boolean;
  initialSection?: number | string;
  sections?: SailingTocSection[];
}

/** 检测系统是否要求减少动态效果（SSR / Node 下安全回 false）。 */
export function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  try {
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches === true;
  } catch {
    return false;
  }
}

/** 把 props 与 options 合成一份引擎选项：显式 props 优先于 options。 */
export function normalizeSailingOptions(input: SailingTocInput = {}): SailingTocOptions {
  const options = input.options && typeof input.options === "object" ? input.options : {};
  const mode: SailingTocMode = (input.mode ?? options.mode) === "demo" ? "demo" : "guide";
  const height = input.height ?? options.height;
  const reduced = input.reducedMotion ?? options.reducedMotion;
  const initialSection = input.initialSection ?? options.initialSection;
  const sections = input.sections ?? options.sections;
  return {
    mode,
    height,
    reducedMotion: typeof reduced === "boolean" ? reduced : undefined,
    initialSection,
    sections: Array.isArray(sections) ? sections : null,
    onClose: typeof options.onClose === "function" ? options.onClose : undefined,
    onModeChange: typeof options.onModeChange === "function" ? options.onModeChange : undefined,
  };
}

/** 11 条帆船路径的显式清单，供外部文档或校验读取。 */
export function sailboatPathSpecs(): SailboatPathSpec[] {
  return SAILBOAT_PATHS.map((d: string, index: number) => ({
    d,
    strokeOnly: SAILBOAT_STROKE_ONLY.includes(index),
  }));
}

/** 纯函数版单帧步进：把滚动位置、弹簧、姿态与水波一次算出，方便外部复用或测试。 */
export function stepSailingFrame(input: {
  scrollTop: number;
  prevScrollTop: number;
  scrollSpeed: number;
  y: number;
  v: number;
  roll: number;
  yaw: number;
  phase: number;
  targetY: number;
  dt: number;
  reducedMotion?: boolean;
}): {
  spring: SpringResult;
  scrollSpeed: ScrollSpeedResult["scrollSpeed"];
  attitude: Attitude;
  centerY: number;
  ripples: [RippleState, RippleState];
} {
  const dt = clamp(input.dt, 0, 0.032);
  const reduced = input.reducedMotion === true;
  const speed = scrollSpeedStep(input.prevScrollTop, input.scrollTop, dt, reduced ? 0 : input.scrollSpeed);
  const targetY = reduced ? input.targetY : input.targetY;
  const spring = reduced
    ? { y: targetY, v: 0, settled: true }
    : springStep({ y: input.y, v: input.v }, targetY, dt);
  const phase = reduced ? 0 : input.phase;
  const attitude = attitudeStep({ roll: input.roll, yaw: input.yaw }, spring.v, reduced ? 0 : speed.scrollSpeed, phase, dt, reduced);
  const centerY = boatCenterY(spring.y, phase);
  const ripples: [RippleState, RippleState] = [
    waterRipple(phase, 0),
    waterRipple(phase, 1),
  ];
  return {
    spring,
    scrollSpeed: reduced ? 0 : speed.scrollSpeed,
    attitude: { roll: attitude.roll, yaw: attitude.yaw },
    centerY,
    ripples,
  };
}