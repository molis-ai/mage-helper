import { useState } from 'react';
import { CalendarEvent, prepareMeeting } from '../lib/ipc';

export function MeetingPrepCard({
  event,
  provider,
  model,
}: {
  event: CalendarEvent;
  provider: string;
  model: string | null;
}) {
  const [content, setContent] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const generate = async () => {
    setLoading(true);
    setError(null);
    setContent(null);
    try {
      const result = await prepareMeeting(provider, model, event);
      setContent(result);
    } catch (e) {
      setError(String(e));
    } finally {
      setLoading(false);
    }
  };

  return (
    <section className="card">
      <div className="card-header">
        <h2>会前准备 · {event.title || '会议'}</h2>
        <button onClick={generate} disabled={loading}>
          {loading ? '生成中…' : content ? '重新生成' : '生成卡片'}
        </button>
      </div>
      {error && <div className="error">{error}</div>}
      {content && <pre className="card-content">{content}</pre>}
      {!content && !loading && !error && (
        <div className="muted">
          点击"生成卡片"，基于会前准备方法论（Skill 1.1 全景图准备 + 1.4 向上汇报）生成建议。
        </div>
      )}
    </section>
  );
}
