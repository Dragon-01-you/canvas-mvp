import { useEffect, useMemo, useRef, useState } from "react";

/**
 * 第 2 页：过渡书匣。
 * 块 04 只做干净可用的列表（顶部回玄关、思考中 / 已收口两组、点一张就进第 3 页）；
 * 微笑 U 弧陈列、2D 游标轨与空格盲测留到块 05 再升级。
 */

function pad(value) {
  return String(Math.max(0, Number(value) || 0)).padStart(2, "0");
}

function baseOf(filePath) {
  return String(filePath || "").split("/").pop().replace(/\.canvas$/i, "").replace(/\.card\.md$/i, "");
}

export function LibraryPage({ folder, copy, theme, onToggleTheme, lang, onLang, onBack, onOpenCanvas }) {
  const [flash, setFlash] = useState("");
  const flashTimer = useRef(null);

  useEffect(() => () => clearTimeout(flashTimer.current), []);

  function flashIt(message) {
    setFlash(String(message || ""));
    clearTimeout(flashTimer.current);
    flashTimer.current = setTimeout(() => setFlash(""), 2400);
  }

  const items = useMemo(() => {
    const list = (folder && Array.isArray(folder.items) ? folder.items : []).slice();
    return list.sort((a, b) => (b.mtimeMs || 0) - (a.mtimeMs || 0));
  }, [folder]);

  const canvases = items.filter((item) => item.kind === "canvas");
  const cards = items.filter((item) => item.kind === "card");
  const sealed = folder ? pad(folder.sealedCount) : "00";
  const active = folder ? pad(folder.activeCount) : "00";

  function openCard(card) {
    const same = canvases.find((item) => baseOf(item.path) === baseOf(card.path));
    if (!same) {
      flashIt(`${copy.libraryEmpty}（${card.title}）`);
      return;
    }
    onOpenCanvas(same.path, same.title);
  }

  return (
    <div className="library" role="main">
      <div className="stage-grain home-grain" aria-hidden="true" />

      <header className="home-topbar">
        <div className="lib-head">
          <button type="button" className="text-btn" onClick={onBack}>{copy.libraryBack}</button>
          <span className="lib-title">{folder ? folder.title : copy.emptyFolder}</span>
          <span className="lib-counts">{sealed} {copy.sealed} · {active} {copy.active}</span>
        </div>
        <div className="home-tools">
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
        <p className="lib-lead">{copy.libraryLeadIn}</p>

        {!items.length ? <p className="home-empty">{copy.libraryEmpty}</p> : null}

        {canvases.length ? (
          <section className="lib-group">
            <h2 className="lib-group-head">{copy.libraryActive}<span>{pad(canvases.length)}</span></h2>
            <ul className="lib-list">
              {canvases.map((item, index) => (
                <li key={item.path}>
                  <button type="button" className="lib-row" onClick={() => onOpenCanvas(item.path, item.title)}>
                    <span className="lib-no">{pad(index + 1)}</span>
                    <span className="lib-name">{item.title}</span>
                    <span className="lib-path">{item.path}</span>
                    <span className="lib-go" aria-hidden="true">→</span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        {cards.length ? (
          <section className="lib-group">
            <h2 className="lib-group-head">{copy.librarySealed}<span>{pad(cards.length)}</span></h2>
            <ul className="lib-list">
              {cards.map((item, index) => (
                <li key={item.path}>
                  <button type="button" className="lib-row is-sealed" onClick={() => openCard(item)}>
                    <span className="lib-no">{pad(index + 1)}</span>
                    <span className="lib-name">{item.title}</span>
                    <span className="lib-path">{item.path}</span>
                    <span className="lib-go" aria-hidden="true">→</span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
      </div>

      {flash ? <div className="home-toast">{flash}</div> : null}
    </div>
  );
}
