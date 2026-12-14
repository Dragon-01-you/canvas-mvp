import { useEffect, useRef, useState } from "react";

/**
 * 手写签名板：Pointer Events 真画笔迹（<path> 平滑串联），
 * 键盘敲名与「跳过」都是兜底，谁都别被一块画板卡在门外。
 */

const BOARD_W = 600;
const BOARD_H = 200;

/** 把一串采样点串成平滑路径：相邻点取中点走二次曲线，笔迹不抖成折线。 */
function smoothPath(points) {
  if (!points || !points.length) return "";
  const [first] = points;
  if (points.length === 1) return `M ${first[0]} ${first[1]} L ${first[0] + 0.6} ${first[1]}`;
  let d = `M ${first[0]} ${first[1]}`;
  for (let i = 1; i < points.length - 1; i += 1) {
    const [x0, y0] = points[i];
    const [x1, y1] = points[i + 1];
    d += ` Q ${x0} ${y0} ${(x0 + x1) / 2} ${(y0 + y1) / 2}`;
  }
  const last = points[points.length - 1];
  d += ` L ${last[0]} ${last[1]}`;
  return d;
}

export function SignatureModal({ open, copy, initialName, onConfirm, onClose }) {
  const [strokes, setStrokes] = useState([]);
  const [name, setName] = useState("");
  const boardRef = useRef(null);
  const drawingRef = useRef(false);

  useEffect(() => {
    if (!open) return;
    setStrokes([]);
    setName(initialName || "");
  }, [open, initialName]);

  if (!open) return null;

  function pointOf(event) {
    const board = boardRef.current;
    if (!board) return [0, 0];
    const rect = board.getBoundingClientRect();
    const x = rect.width ? ((event.clientX - rect.left) / rect.width) * BOARD_W : 0;
    const y = rect.height ? ((event.clientY - rect.top) / rect.height) * BOARD_H : 0;
    return [Math.round(x * 10) / 10, Math.round(y * 10) / 10];
  }

  function onPointerDown(event) {
    event.preventDefault();
    if (event.currentTarget && event.currentTarget.setPointerCapture) {
      try {
        event.currentTarget.setPointerCapture(event.pointerId);
      } catch {
        /* 个别宿主不给捕获，照样能画 */
      }
    }
    drawingRef.current = true;
    const point = pointOf(event);
    setStrokes((prev) => [...prev, [point]]);
  }

  function onPointerMove(event) {
    if (!drawingRef.current) return;
    const point = pointOf(event);
    setStrokes((prev) => {
      if (!prev.length) return prev;
      const next = prev.slice();
      const last = next[next.length - 1].slice();
      last.push(point);
      next[next.length - 1] = last;
      return next;
    });
  }

  function endStroke() {
    drawingRef.current = false;
  }

  function confirm() {
    const paths = strokes.map(smoothPath).filter(Boolean);
    onConfirm({ name: name.trim(), paths });
  }

  function skip() {
    onConfirm({ name: "", paths: [], skipped: true });
  }

  return (
    <div className="modal-scrim home-scrim" role="dialog" aria-modal="true" aria-label={copy.sigTitle}>
      <div className="modal sig-modal">
        <div className="panel-head">
          <span>{copy.sigTitle}</span>
          <button type="button" className="icon-btn" title={copy.sigSkip} onClick={onClose}>×</button>
        </div>
        <p className="modal-lead">{copy.sigLead}</p>

        <div className="sig-board-wrap">
          <svg
            ref={boardRef}
            className="sig-board"
            viewBox={`0 0 ${BOARD_W} ${BOARD_H}`}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={endStroke}
            onPointerCancel={endStroke}
            onPointerLeave={endStroke}
            role="img"
            aria-label={copy.sigBoardHint}
          >
            <line className="sig-baseline" x1="26" y1="152" x2="574" y2="152" />
            {strokes.map((points, index) => (
              <path key={index} className="sig-stroke" d={smoothPath(points)} />
            ))}
          </svg>
          {strokes.length ? null : <span className="sig-hint">{copy.sigBoardHint}</span>}
        </div>

        <div className="sig-row">
          <button type="button" className="text-btn" onClick={() => setStrokes([])}>{copy.sigClear}</button>
          <label className="sig-name">
            <span>{copy.sigType}</span>
            <input
              className="modal-input"
              value={name}
              placeholder={copy.sigTypePlaceholder}
              onChange={(event) => setName(event.target.value)}
            />
          </label>
        </div>

        <div className="modal-acts">
          <button type="button" className="text-btn" onClick={skip}>{copy.sigSkip}</button>
          <button type="button" className="text-btn primary" onClick={confirm}>{copy.sigConfirm}</button>
        </div>
      </div>
    </div>
  );
}
