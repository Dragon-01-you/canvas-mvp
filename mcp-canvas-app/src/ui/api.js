import { createContext, useContext } from "react";

/** 画布交互回调统一从这里拿，节点组件不必层层传 props。 */
export const CanvasCtx = createContext(null);

export function useCanvasApi() {
  const api = useContext(CanvasCtx);
  if (!api) throw new Error("CanvasCtx 没有挂上，节点组件必须放在 App 里面");
  return api;
}
