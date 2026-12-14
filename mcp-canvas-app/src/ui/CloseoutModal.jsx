import { useEffect, useState } from "react";

/**
 * 本人手写收口：只收手写字，不放任何一键生成 / 代写 / 补全入口。
 * 三栏任一为空白就在原地拦下，不提交、不落盘。
 */
const FIELDS = [
  {
    key: "title",
    label: "知识卡标题",
    hint: "默认带入当前问题锚点，改成你自己认得出的名字。",
    rows: 0,
  },
  {
    key: "whatSolved",
    label: "解决什么",
    hint: "谁的什么问题、在哪一步被解决了。写你自己的话，不写漂亮话。",
    rows: 4,
  },
  {
    key: "howTo",
    label: "怎么做",
    hint: "你真的走了一遍的步骤：先做哪步、哪步卡住、怎么绕过去。",
    rows: 5,
  },
  {
    key: "boundary",
    label: "适用边界",
    hint: "什么情况下这套不管用，下次遇到哪类问题要先另想办法。",
    rows: 4,
  },
];

const BLANK = { title: "", whatSolved: "", howTo: "", boundary: "" };

export function CloseoutModal({ open, defaultTitle, onClose, onSubmit }) {
  const [form, setForm] = useState(BLANK);
  const [errors, setErrors] = useState({});

  useEffect(() => {
    if (!open) return;
    setForm({ ...BLANK, title: String(defaultTitle || "") });
    setErrors({});
  }, [open, defaultTitle]);

  if (!open) return null;

  const update = (key, value) => {
    setForm((prev) => ({ ...prev, [key]: value }));
    setErrors((prev) => (prev[key] ? { ...prev, [key]: "" } : prev));
  };

  const submit = () => {
    const next = {};
    for (const field of FIELDS) {
      if (!String(form[field.key] || "").trim()) next[field.key] = `「${field.label}」还没写，收口不能空白过关`;
    }
    setErrors(next);
    if (Object.keys(next).length) return;
    onSubmit({
      title: form.title.replace(/\s+/g, " ").trim(),
      whatSolved: form.whatSolved.trim(),
      howTo: form.howTo.trim(),
      boundary: form.boundary.trim(),
    });
  };

  return (
    <div className="modal-scrim" role="presentation" onClick={onClose}>
      <div
        className="panel modal"
        role="dialog"
        aria-modal="true"
        aria-label="本人手写收口"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="panel-head">
          <span>收口成知识卡 · 本人手写</span>
          <button type="button" className="icon-btn" aria-label="关闭" title="关闭" onClick={onClose}>×</button>
        </div>
        <p className="modal-lead">
          三栏只由你写。写不下去就先去画布上把那一步跑完，回头再收口。
        </p>

        {FIELDS.map((field) => (
          <label key={field.key} className="field" data-error={errors[field.key] ? "true" : undefined}>
            <span className="field-label">
              {field.label}
              <em>{field.hint}</em>
            </span>
            {field.rows ? (
              <textarea
                className="modal-area"
                rows={field.rows}
                value={form[field.key]}
                placeholder={`${field.label}（本人填写）`}
                onChange={(event) => update(field.key, event.target.value)}
              />
            ) : (
              <input
                className="modal-input"
                type="text"
                value={form[field.key]}
                placeholder="给这张知识卡起个名字"
                onChange={(event) => update(field.key, event.target.value)}
              />
            )}
            {errors[field.key] ? <span className="field-err">{errors[field.key]}</span> : null}
          </label>
        ))}

        <div className="modal-acts">
          <button type="button" className="text-btn" onClick={onClose}>先不归档</button>
          <button type="button" className="text-btn primary" onClick={submit}>确认收口归档</button>
        </div>
      </div>
    </div>
  );
}
