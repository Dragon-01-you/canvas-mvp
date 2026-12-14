import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { SpecimenDeck } from "./SpecimenDeck.jsx";
import { VernierRail } from "./VernierRail.jsx";
import {
  draftCanvasPathOf,
  filterSpecimens,
  indexOfKey,
  initialSpecimenKey,
  mergeSpecimens,
  resolveActiveKey,
  resolveJumpTarget,
  scopeCounts,
  stepKey,
} from "./library-model.js";

/**
 * 第 2 页：主题藏书与标本检阅。
 *
 * 一处真源：{ folderId, activeCardId, filterQuery, filterScope, isBlindTesting, editingField, focusedPreview }
 * 上方微笑 U 弧、顶栏三个筛选胶囊的计数、底部 2D 游标琴键轨，全部由同一份 visible 与同一个 activeCardId 驱动；
 * 筛选一变，旧卡不在新列表里就立刻收敛到第一张可见卡。
 */

const EMPTY_VIEW = {
  folderId: "",
  activeCardId: "",
  filterQuery: "",
  filterScope: "all",
  isBlindTesting: false,
  editingField: "",
  focusedPreview: false,
};

function pad(value) {
  return String(Math.max(0, Number(value) || 0)).padStart(2, "0");
}

export function LibraryPage({
  folder,
  folderNo,
  copy,
  theme,
  onToggleTheme,
  lang,
  onLang,
  onBack,
  onOpenCanvas,
  onCreateCanvas,
  bridge,
  live,
}) {
  const [view, setView] = useState(() => ({
    ...EMPTY_VIEW,
    folderId: (folder && folder.folderId) || "",
  }));
  const [overrides, setOverrides] = useState({});
  const [flash, setFlash] = useState("");
  const flashTimer = useRef(null);
  const searchRef = useRef(null);

  const flashIt = useCallback((message) => {
    setFlash(String(message || ""));
    clearTimeout(flashTimer.current);
    flashTimer.current = setTimeout(() => setFlash(""), 3200);
  }, []);

  useEffect(() => () => clearTimeout(flashTimer.current), []);

  const allSpecimens = useMemo(() => {
    const base = mergeSpecimens(folder && Array.isArray(folder.items) ? folder.items : []);
    return base.map((item) => (overrides[item.path] ? { ...item, ...overrides[item.path] } : item));
  }, [folder, overrides]);

  const counts = useMemo(() => scopeCounts(allSpecimens), [allSpecimens]);

  const visible = useMemo(() => filterSpecimens(allSpecimens, {
    query: view.filterQuery,
    scope: view.filterScope,
  }), [allSpecimens, view.filterQuery, view.filterScope]);

  const activeKey = resolveActiveKey(visible, view.activeCardId);
  const activeIndex = Math.max(0, indexOfKey(visible, activeKey));
  const activeCard = visible[activeIndex] || null;

  // 换一只匣：整页状态归零，落点停在匣里最近那张卡。
  useEffect(() => {
    const base = mergeSpecimens(folder && Array.isArray(folder.items) ? folder.items : []);
    setOverrides({});
    setView({
      ...EMPTY_VIEW,
      folderId: (folder && folder.folderId) || "",
      activeCardId: initialSpecimenKey(base, folder && folder.latestCardTitle),
    });
    // 只在换匣时重置一次
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [folder]);

  // 筛选把旧卡筛掉了：立刻收敛到第一张可见卡，顺便收起编辑与盲测。
  useEffect(() => {
    if (activeKey === view.activeCardId) return;
    setView((prev) => ({
      ...prev,
      activeCardId: activeKey,
      editingField: "",
      isBlindTesting: false,
    }));
  }, [activeKey, view.activeCardId]);

  const move = useCallback((delta) => {
    setView((prev) => ({
      ...prev,
      activeCardId: stepKey(visible, prev.activeCardId, delta),
      editingField: "",
      isBlindTesting: false,
    }));
  }, [visible]);

  // 键盘：空格盲测、/ 聚焦检索、左右走游标、Esc 收回。
  useEffect(() => {
    const isTyping = () => {
      const el = typeof document === "undefined" ? null : document.activeElement;
      if (!el) return false;
      const tag = String(el.tagName || "").toLowerCase();
      return tag === "input" || tag === "textarea" || el.isContentEditable === true;
    };

    const onKeyDown = (event) => {
      if (event.isComposing) return; // 中文输入法合成中，一个键都不抢
      const typing = isTyping();

      if (event.code === "Space") {
        if (typing || view.editingField) return;
        event.preventDefault();
        setView((prev) => (prev.isBlindTesting ? prev : { ...prev, isBlindTesting: true }));
        return;
      }

      if (event.key === "/" && !typing) {
        event.preventDefault();
        if (searchRef.current) searchRef.current.focus();
        return;
      }

      if (event.key === "Escape") {
        if (view.editingField) {
          setView((prev) => ({ ...prev, editingField: "" }));
          return;
        }
        setView((prev) => (prev.filterQuery ? { ...prev, filterQuery: "" } : prev));
        if (typing && document.activeElement && typeof document.activeElement.blur === "function") {
          document.activeElement.blur();
        }
        return;
      }

      if (typing || view.editingField) return;
      if (event.key === "ArrowLeft") {
        event.preventDefault();
        move(-1);
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        move(1);
      }
    };

    const onKeyUp = (event) => {
      if (event.code !== "Space") return;
      setView((prev) => (prev.isBlindTesting ? { ...prev, isBlindTesting: false } : prev));
    };

    const onBlur = () => {
      setView((prev) => (prev.isBlindTesting ? { ...prev, isBlindTesting: false } : prev));
    };

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
    };
  }, [move, view.editingField, view.isBlindTesting]);

  function selectCard(key) {
    setView((prev) => ({ ...prev, activeCardId: key, editingField: "", isBlindTesting: false }));
  }

  function setScope(scope) {
    setView((prev) => ({ ...prev, filterScope: scope, editingField: "" }));
  }

  async function commitField(field, rawValue) {
    const card = activeCard;
    setView((prev) => ({ ...prev, editingField: "" }));
    if (!card) return;
    const value = String(rawValue == null ? "" : rawValue).trim();
    const before = String(card[field] || "").trim();
    if (value === before) return;

    const next = {
      whatSolved: card.whatSolved || "",
      howTo: card.howTo || "",
      boundary: card.boundary || "",
      [field]: value,
    };
    setOverrides((prev) => ({ ...prev, [card.path]: next }));

    if (!card.sealed) {
      flashIt(copy.libDraftKept);
      return;
    }
    if (!live || !bridge) {
      flashIt(copy.libSavedPreview);
      return;
    }
    if (!next.whatSolved || !next.howTo || !next.boundary) {
      flashIt(copy.libNeedThree);
      return;
    }
    try {
      await bridge.saveKnowledgeCard({
        cardPath: card.path,
        title: card.title,
        whatSolved: next.whatSolved,
        howTo: next.howTo,
        boundary: next.boundary,
      });
      flashIt(`${copy.libSaved} ${card.path}`);
    } catch (err) {
      flashIt(`${copy.libSaveFail}${err && err.message ? err.message : err}`);
    }
  }

  function jumpToCanvas() {
    const target = resolveJumpTarget(activeCard);
    if (!target.ok) {
      flashIt(target.message);
      return;
    }
    onOpenCanvas(target.canvasPath, target.title);
  }

  function explainNoPair() {
    const target = resolveJumpTarget(activeCard);
    flashIt(target.ok ? copy.libJumpNow : target.message);
    if (target.ok) onOpenCanvas(target.canvasPath, target.title);
  }

  async function makeCanvas() {
    const card = activeCard;
    if (!card) return;
    const path = draftCanvasPathOf(card);
    const name = String(path).split("/").pop().replace(/\.canvas$/i, "");
    try {
      await onCreateCanvas({
        name,
        title: card.name,
        dir: (folder && folder.folderId) || "",
        summary: card.whatSolved || card.draftSummary || "",
      });
    } catch (err) {
      flashIt(`开画布失败：${err && err.message ? err.message : err}`);
    }
  }

  const scopePills = [
    { key: "all", label: copy.libFilterAll, count: counts.all },
    { key: "sealed", label: copy.libFilterSealed, count: counts.sealed },
    { key: "draft", label: copy.libFilterDraft, count: counts.draft },
  ];

  return (
    <div className="library" role="main">
      <div className="stage-grain home-grain" aria-hidden="true" />

      <header className="library-bar">
        <div className="lib-head">
          <button type="button" className="text-btn" onClick={onBack}>{copy.libraryBack}</button>
          <span className="lib-crumb">
            <span className="lib-folder-no">{pad(folderNo || 1)}</span>
            <span className="lib-crumb-dot" aria-hidden="true">·</span>
            <span className="lib-title">{folder ? folder.title : copy.emptyFolder}</span>
          </span>
          <div className="lib-pills" role="group" aria-label={copy.libFilterLabel}>
            {scopePills.map((pill) => (
              <button
                key={pill.key}
                type="button"
                className="lib-pill"
                data-on={view.filterScope === pill.key ? "true" : "false"}
                onClick={() => setScope(pill.key)}
              >
                {pill.label} <span className="lib-pill-count">{pad(pill.count)}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="home-tools">
          <label className="lib-search">
            <span className="lib-search-slash" aria-hidden="true">/</span>
            <input
              ref={searchRef}
              className="lib-search-input"
              value={view.filterQuery}
              onChange={(event) => setView((prev) => ({ ...prev, filterQuery: event.target.value }))}
              placeholder={copy.libSearch}
              aria-label={copy.libSearchLabel}
              spellCheck={false}
            />
            {view.filterQuery ? (
              <button
                type="button"
                className="lib-search-clear"
                title={copy.cancel}
                onClick={() => setView((prev) => ({ ...prev, filterQuery: "" }))}
              >
                ×
              </button>
            ) : null}
          </label>
          <span className="divider" aria-hidden="true" />
          <button
            type="button"
            className="text-btn"
            title={lang === "en" ? "切回中文" : "Switch to English"}
            onClick={() => onLang(lang === "en" ? "zh" : "en")}
          >
            {copy.lang}
          </button>
          <button type="button" className="text-btn" title="切换昼夜" aria-label="切换昼夜" onClick={onToggleTheme}>
            <span style={{ color: theme === "light" ? "var(--ink)" : "var(--ink-3)" }}>{copy.day}</span>
            {" / "}
            <span style={{ color: theme === "dark" ? "var(--ink)" : "var(--ink-3)" }}>{copy.night}</span>
          </button>
        </div>
      </header>

      <div className="lib-body">
        {visible.length ? (
          <SpecimenDeck
            card={activeCard}
            visible={visible}
            activeIndex={activeIndex}
            blind={view.isBlindTesting}
            focused={view.focusedPreview}
            editingField={view.editingField}
            plotVariant={activeIndex}
            copy={copy}
            onSelect={selectCard}
            onToggleFocus={() => setView((prev) => ({ ...prev, focusedPreview: !prev.focusedPreview }))}
            onStartEdit={(field) => setView((prev) => ({ ...prev, editingField: field }))}
            onCommit={commitField}
            onJump={jumpToCanvas}
            onExplainNoPair={explainNoPair}
            onMakeCanvas={makeCanvas}
          />
        ) : (
          <p className="home-empty lib-empty">
            {allSpecimens.length ? copy.libNothing : copy.libraryEmpty}
          </p>
        )}

        <p className="lib-hint">{copy.libHint}</p>
      </div>

      {visible.length ? (
        <VernierRail
          items={visible}
          activeIndex={activeIndex}
          copy={copy}
          onPick={selectCard}
        />
      ) : null}

      {flash ? <div className="home-toast">{flash}</div> : null}
    </div>
  );
}
