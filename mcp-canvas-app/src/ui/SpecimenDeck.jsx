import { useEffect, useRef, useState } from "react";
import { arcGeometry } from "./library-model.js";

/**
 * 微笑 U 弧 + 0° 四象限主卡。
 * 这一层只管摆位置与画质感：状态与落盘全在 LibraryPage，自己不存真源。
 */

const WING_WIDTH = 152;
const WING_HEIGHT = 220;

/** 窄屏逐级收翼：远翼先收起，中央主卡始终 0° 正位、不横溢。纵版标本牌更宽，阈值随之放宽。 */
function wingSpanOf(width) {
  if (width >= 1720) return 3;
  if (width >= 1400) return 2;
  if (width >= 1000) return 1;
  return 0;
}

function useWingSpan() {
  const [span, setSpan] = useState(() => (
    typeof window === "undefined" ? 1 : wingSpanOf(window.innerWidth)
  ));
  useEffect(() => {
    const onResize = () => setSpan(wingSpanOf(window.innerWidth));
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  return span;
}

/** 来源短标：只留「文件夹名 · 文件名」，完整路径放进悬停提示；根目录下的文件只显示文件名。 */
function originLabelOf(cardPath) {
  const parts = String(cardPath || "").split("/").filter(Boolean);
  const file = parts.pop() || "";
  const folder = parts.length ? parts[parts.length - 1] : "";
  return folder ? `${folder} · ${file}` : file;
}

/** 一格正文：平时是文字，点一下就换成原地编辑的文本框。 */
function SpecimenCell({ field, label, value, placeholder, editing, onStart, onCommit }) {
  const [draft, setDraft] = useState(value);

  useEffect(() => {
    setDraft(value);
  }, [value, editing]);

  if (editing) {
    return (
      <section className="spec-cell is-editing">
        <h3 className="spec-label">{label}</h3>
        <textarea
          className="spec-input"
          value={draft}
          autoFocus
          spellCheck={false}
          aria-label={label}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={() => onCommit(field, draft)}
          onDoubleClick={(event) => event.stopPropagation()}
          onKeyDown={(event) => {
            // 中文输入法合成中：回车是上屏，Esc 是取消候选，一个都不当命令。
            if (event.nativeEvent && event.nativeEvent.isComposing) return;
            if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
              event.preventDefault();
              onCommit(field, draft);
            } else if (event.key === "Escape") {
              event.preventDefault();
              onCommit(field, value);
            }
          }}
        />
        <span className="spec-save-hint">Ctrl / ⌘ + Enter 落盘 · Esc 放回原样</span>
      </section>
    );
  }

  return (
    <section className="spec-cell">
      <h3 className="spec-label">{label}</h3>
      <p
        className={`editable-text${value ? "" : " is-empty"}`}
        tabIndex={0}
        role="button"
        title="单击原地改这一栏"
        onClick={(event) => {
          event.stopPropagation();
          onStart(field);
        }}
        onDoubleClick={(event) => event.stopPropagation()}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            onStart(field);
          }
        }}
      >
        {value || placeholder}
      </p>
    </section>
  );
}

export function SpecimenDeck({
  card,
  visible,
  activeIndex,
  blind,
  focused,
  editingField,
  copy,
  onSelect,
  onToggleFocus,
  onStartEdit,
  onCommit,
  onJump,
  onExplainNoPair,
  onMakeCanvas,
}) {
  const span = useWingSpan();
  if (!card) {
    return <p className="home-empty deck-empty">{copy.libraryEmpty}</p>;
  }

  const wings = [];
  for (let distance = 1; distance <= span; distance += 1) {
    const left = visible[activeIndex - distance];
    if (left) wings.push({ item: left, offset: -distance });
    const right = visible[activeIndex + distance];
    if (right) wings.push({ item: right, offset: distance });
  }
  const leftWings = wings.filter((wing) => wing.offset < 0).sort((a, b) => a.offset - b.offset);
  const rightWings = wings.filter((wing) => wing.offset > 0).sort((a, b) => a.offset - b.offset);

  const wingNode = (wing) => {
    const geo = arcGeometry(wing.offset);
    const item = wing.item;
    const wingTag = (item.tags && item.tags[0]) || (item.sealed ? copy.libSeal : copy.libDraft);
    return (
      <button
        key={item.key}
        type="button"
        className={`wing${item.sealed ? " is-sealed" : ""}${focused ? " is-dimmed" : ""}`}
        style={{
          "--lift": `${geo.lift}px`,
          "--scale": geo.scale,
          width: `${WING_WIDTH}px`,
          height: `${WING_HEIGHT}px`,
        }}
        title={`${item.serial} ${item.name}`}
        onClick={() => onSelect(item.key)}
      >
        <span className="wing-top">
          <span className="wing-no">{item.serial}</span>
        </span>
        <span className="wing-name">{item.name}</span>
        <span className="wing-tag">{wingTag}</span>
      </button>
    );
  };

  const hasPair = Boolean(card.pairedCanvasPath);
  const jumpLabel = hasPair ? copy.libOpenCanvas : copy.libMakeCanvas;
  const emptyWhy = card.sealed ? copy.libEmptyWrite : copy.libDraftWhy;
  const emptyHow = card.sealed ? copy.libEmptyWrite : copy.libDraftHow;
  const emptyBoundary = card.sealed ? copy.libEmptyWrite : copy.libDraftBoundary;
  const emptyUnderstanding = card.sealed ? copy.libEmptyWrite : copy.libDraftUnderstanding;

  function handleDoubleClick(event) {
    const target = event.target;
    // 文字、输入框、按钮上的双击是「选词 / 连点」，一律就地放行，绝不拐进画布。
    if (target instanceof Element && target.closest(".editable-text, textarea, input, button, a")) {
      event.stopPropagation();
      return;
    }
    if (hasPair) onJump();
    else onExplainNoPair();
  }

  return (
    <div className={`deck${focused ? " is-focused" : ""}`}>
      <div className="deck-arc" onDoubleClick={(event) => event.stopPropagation()}>
        {leftWings.map(wingNode)}
        <article
          key={card.key}
          className={`spec-card${card.sealed ? " is-sealed" : " is-draft"}`}
          onDoubleClick={handleDoubleClick}
          aria-label={`${card.serial} ${card.name}`}
        >
          <header className="spec-top">
            <div className="spec-id">
              <span className="spec-no">{card.serial}</span>
              <span className={`spec-state${card.sealed ? " is-sealed" : ""}`}>
                {card.sealed ? copy.libSeal : copy.libDraft}
              </span>
            </div>
            <h2 className="spec-title">{card.name}</h2>
            <div className="spec-tags">
              {(card.tags || []).length
                ? card.tags.map((tag) => <span key={tag} className="spec-tag">{tag}</span>)
                : <span className="spec-tag is-quiet">{card.sealed ? copy.libNoTags : copy.libDraftTag}</span>}
            </div>
            <button
              type="button"
              className="spec-zoom"
              onClick={(event) => {
                event.stopPropagation();
                onToggleFocus();
              }}
            >
              {focused ? copy.libCollapse : copy.libExpand}
            </button>
          </header>

          <div className="spec-lower">
            <div className="spec-pair">
              <SpecimenCell
                field="whatSolved"
                label={copy.libWhy}
                value={card.whatSolved}
                placeholder={emptyWhy}
                editing={editingField === "whatSolved"}
                onStart={onStartEdit}
                onCommit={onCommit}
              />
              <SpecimenCell
                field="howTo"
                label={copy.libHow}
                value={card.howTo}
                placeholder={emptyHow}
                editing={editingField === "howTo"}
                onStart={onStartEdit}
                onCommit={onCommit}
              />
            </div>

            <div className="spec-base">
              <SpecimenCell
                field="boundary"
                label={copy.libBoundary}
                value={card.boundary}
                placeholder={emptyBoundary}
                editing={editingField === "boundary"}
                onStart={onStartEdit}
                onCommit={onCommit}
              />
              <SpecimenCell
                field="understanding"
                label={copy.libUnderstanding}
                value={card.understanding || ""}
                placeholder={emptyUnderstanding}
                editing={editingField === "understanding"}
                onStart={onStartEdit}
                onCommit={onCommit}
              />
              {card.sealed ? <span className="spec-notch" aria-hidden="true" /> : null}
            </div>

            <footer className="spec-acts">
              <span className="spec-origin" title={card.path}>{originLabelOf(card.path)}</span>
              <button
                type="button"
                className="text-btn"
                onClick={(event) => {
                  event.stopPropagation();
                  if (hasPair) onJump();
                  else onMakeCanvas();
                }}
              >
                {jumpLabel}
              </button>
            </footer>

            {blind ? (
              <div className="spec-blind" role="status">
                <span className="spec-blind-mark" aria-hidden="true">◡</span>
                <span>{copy.libBlind}</span>
              </div>
            ) : null}
          </div>
        </article>
        {rightWings.map(wingNode)}
      </div>
    </div>
  );
}
