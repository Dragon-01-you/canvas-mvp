/**
 * SailingToc.tsx — 薄 React 包装层。
 *
 * 只负责挂载 SailingTocEngine、在卸载或依赖变更时 destroy()，以及把关闭回调透传出去；
 * 所有排版、滚动、物理与交互都留在框架无关的 SailingTocEngine.js 里。
 */

import { useEffect, useMemo, useRef } from "react";
import { SailingTocEngine } from "./SailingTocEngine.js";
import { normalizeSailingOptions } from "./motion-runtime";
import type { SailingTocMode, SailingTocOptions, SailingTocSection } from "./motion-runtime";

export interface SailingTocProps {
  mode?: SailingTocMode;
  options?: SailingTocOptions;
  height?: number | string;
  reducedMotion?: boolean;
  initialSection?: number | string;
  sections?: SailingTocSection[];
  onClose?: () => void;
}

export function SailingToc(props: SailingTocProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const onCloseRef = useRef<(() => void) | undefined>(props.onClose);
  onCloseRef.current = props.onClose;

  const mode: SailingTocMode = (props.mode ?? props.options?.mode) === "demo" ? "demo" : "guide";
  const options = props.options || {};
  const height = props.height ?? options.height;
  const reducedMotion = props.reducedMotion ?? options.reducedMotion;
  const initialSection = props.initialSection ?? options.initialSection;
  const sections = props.sections ?? options.sections;

  const signature = useMemo(
    () => JSON.stringify({
      mode,
      height: height ?? null,
      reducedMotion: typeof reducedMotion === "boolean" ? reducedMotion : null,
      initialSection: initialSection ?? null,
      sections: Array.isArray(sections) ? sections : null,
    }),
    [mode, height, reducedMotion, initialSection, sections],
  );

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return undefined;
    const normalized = normalizeSailingOptions({ mode, options, height, reducedMotion, initialSection, sections });
    const engine = new SailingTocEngine(host, {
      ...normalized,
      mode,
      onClose: () => {
        if (typeof onCloseRef.current === "function") onCloseRef.current();
      },
    });
    return () => {
      engine.destroy();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature]);

  const hostHeight = typeof height === "number" ? `${height}px` : (height || "100%");
  return <div ref={hostRef} className="sailing-toc-host" style={{ height: hostHeight }} />;
}

export default SailingToc;