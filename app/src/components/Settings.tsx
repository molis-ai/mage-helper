import { useState } from 'react';
import { deleteApiKey, ProviderInfo, saveApiKey, testApiKey } from '../lib/ipc';

export function Settings({
  providers,
  onClose,
}: {
  providers: ProviderInfo[];
  onClose: () => void;
}) {
  const [keys, setKeys] = useState<Record<string, string>>({});
  const [testing, setTesting] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  const save = async (id: string) => {
    const key = keys[id];
    if (!key) return;
    await saveApiKey(id, key);
    setStatus(`${id} 已保存`);
    setKeys({});
    onClose();
  };
  const remove = async (id: string) => {
    await deleteApiKey(id);
    setStatus(`${id} 已删除`);
    onClose();
  };
  const test = async (id: string) => {
    setTesting(id);
    setStatus(null);
    try {
      await testApiKey(id);
      setStatus(`${id} Key 验证通过 ✓`);
    } catch (e) {
      setStatus(`${id} 验证失败: ${e}`);
    } finally {
      setTesting(null);
    }
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2>API Key 设置</h2>
          <button onClick={onClose}>×</button>
        </div>
        <div className="modal-body">
          <p className="muted small">
            数据本地处理，Key 存系统钥匙串。调用 LLM 时仅发送分析必需内容（最小必要出域）。
          </p>
          {providers.map((p) => (
            <div key={p.id} className="provider-row">
              <div className="provider-info">
                <strong>{p.name}</strong>
                <div className="muted small">{p.base_url}</div>
                <div className="muted small">默认模型：{p.default_model}</div>
              </div>
              <input
                type="password"
                placeholder={p.has_key ? '已保存（输入新值覆盖）' : '粘贴 API Key'}
                value={keys[p.id] ?? ''}
                onChange={(e) => setKeys({ ...keys, [p.id]: e.target.value })}
              />
              <div className="provider-actions">
                <button onClick={() => save(p.id)} disabled={!keys[p.id]}>
                  保存
                </button>
                <button onClick={() => test(p.id)} disabled={testing === p.id || !p.has_key}>
                  {testing === p.id ? '测试中…' : '测试'}
                </button>
                {p.has_key && <button onClick={() => remove(p.id)}>删除</button>}
              </div>
            </div>
          ))}
          {status && <div className="status">{status}</div>}
        </div>
      </div>
    </div>
  );
}
