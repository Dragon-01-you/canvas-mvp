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

/**
 * 右上角单色几何制图微插画：四套线稿轮流配，1px 细线、只认一种墨色。
 * 0 定位框 · 1 坐标偏移 · 2 流程图 · 3 网格线稿
 */
function SpecimenPlot({ variant }) {
  const line = {
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1,
    vectorEffect: "non-scaling-stroke",
    strokeLinecap: "round",
    strokeLinejoin: "round",
  };
  const shapes = [
    // 0 定位框：外框 + 内框 + 左上角十字准星
    <>
      <rect {...line} x="14" y="18" width="118" height="78" />
      <rect {...line} x="40" y="38" width="66" height="38" />
      <path {...line} d="M14 18l26 20M132 18l-26 20" strokeDasharray="2 3" />
      <path {...line} d="M8 18h12M14 12v12" />
    </>,
    // 1 坐标偏移：一条轴 + 一张牌 + 偏移箭头
    <>
      <path {...line} d="M16 96V14M16 96h116" />
      <path {...line} d="M52 22v62h56V22" strokeDasharray="2 3" />
      <rect {...line} x="66" y="38" width="42" height="46" />
      <path {...line} d="M112 30h16M128 30l-4-3M128 30l-4 3" />
      <path {...line} d="M66 30h42" strokeDasharray="1 4" />
    </>,
    // 2 流程图：两个框 + 一段箭头 + 一个括号
    <>
      <rect {...line} x="12" y="26" width="46" height="30" />
      <rect {...line} x="94" y="66" width="46" height="30" />
      <path {...line} d="M58 41h22v40h14" />
      <path {...line} d="M94 81l-6-3M94 81l-6 3" />
      <path {...line} d="M12 68h30M12 74h18" strokeDasharray="2 3" />
    </>,
    // 3 网格线稿：细网格 + 一盏被圈住的格
    <>
      {[0, 1, 2, 3, 4].map((i) => (
        <path key={`v${i}`} {...line} d={`M${18 + i * 24} 16v84`} strokeOpacity="0.42" />
      ))}
      {[0, 1, 2, 3].map((i) => (
        <path key={`h${i}`} {...line} d={`M14 ${20 + i * 26}h112`} strokeOpacity="0.42" />
      ))}
      <rect {...line} x="66" y="46" width="24" height="26" />
      <circle {...line} cx="78" cy="59" r="3" />
    </>,
  ];
  return (
    <svg viewBox="0 0 160 112" role="presentation" focusable="false">
      <g className="spec-plot-ink">{shapes[(Number(variant) || 0) % shapes.length]}</g>
    </svg>
  );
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
  plotVariant,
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
          {item.sealed
            ? <span className="wing-seal" aria-hidden="true" />
            : <span className="wing-mark" aria-hidden="true" />}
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

          <figure className="spec-plot" aria-hidden="true">
            <SpecimenPlot variant={plotVariant} />
          </figure>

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
              {card.sealed ? <span className="spec-notch" aria-hidden="true" /> : null}
            </div>

            <footer className="spec-acts">
              <span className="spec-origin" title={card.path}>{card.path}</span>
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
