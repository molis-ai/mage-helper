/** 工作台：步骤 / 分支 / 慎用（从 CaseWorkbench 拆出） */
export function CaseAdviceExtras({
  steps,
  branches,
  caution,
}: {
  steps?: string[];
  branches?: string[];
  caution?: string;
}) {
  return (
    <>
      {steps && steps.length > 0 && (
        <div className="panel" style={{ maxWidth: 620 }}>
          <div className="section-kicker" style={{ marginBottom: 6 }}>
            现在先做什么
          </div>
          <ol className="steps-list">
            {steps.map((s, i) => (
              <li key={i}>{s}</li>
            ))}
          </ol>
        </div>
      )}
      {branches && branches.length > 0 && (
        <details className="panel" style={{ maxWidth: 620, boxShadow: 'none' }}>
          <summary style={{ fontWeight: 800, cursor: 'pointer' }}>对方若继续压…</summary>
          <ul style={{ margin: '8px 0 0', paddingLeft: 18 }}>
            {branches.map((b, i) => (
              <li key={i} style={{ marginBottom: 6, fontWeight: 600 }}>
                {b}
              </li>
            ))}
          </ul>
        </details>
      )}
      {caution && (
        <div className="caution">
          <b>注意：这招别乱用</b>
          {caution}
        </div>
      )}
    </>
  );
}
