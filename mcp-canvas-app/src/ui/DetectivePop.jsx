/** 8px 暗线侦探指示点浮出的轻气泡：A1–A6 告警 + 最多 3 条带原文的追问。 */
export function DetectivePop({ alerts, questions, onFocus, onClose }) {
  return (
    <div className="panel detective-pop" role="dialog" aria-label="暗线侦探">
      <div className="panel-head">
        <span>暗线侦探 · 只读</span>
        <button type="button" className="icon-btn" aria-label="收起" title="收起" onClick={onClose}>×</button>
      </div>

      <div className="panel-title">告警 A1–A6</div>
      {alerts && alerts.length ? (
        alerts.map((alert) => (
          <div key={alert.code} className="alert-item">
            <div className="alert-code">{alert.code}</div>
            <div className="alert-title">{alert.title}</div>
            <div className="alert-detail">{alert.detail}</div>
          </div>
        ))
      ) : (
        <p className="empty-note">这一轮没踩红线：左右配比、孤立卡、单卡字数、产出区都还行。</p>
      )}

      <div className="panel-title" style={{ marginTop: 10 }}>追问（最多 3 条）</div>
      {questions && questions.length ? (
        questions.map((question, index) => (
          <button
            key={index}
            type="button"
            className="question-item"
            title="点一下飞到相关卡"
            onClick={() => onFocus(question.nodeIds)}
          >
            {question.text}
          </button>
        ))
      ) : (
        <p className="empty-note">暂时没有问题要追问你。</p>
      )}
    </div>
  );
}
