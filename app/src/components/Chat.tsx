import { useRef, useState } from 'react';
import { ChatMessage, chatStream } from '../lib/ipc';

export function Chat({ provider, model }: { provider: string; model: string | null }) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [streaming, setStreaming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const assistantRef = useRef('');

  const send = async () => {
    if (!input.trim() || streaming) return;
    const userMsg: ChatMessage = { role: 'user', content: input };
    const history = messages;
    setMessages([...messages, userMsg, { role: 'assistant', content: '' }]);
    setInput('');
    setStreaming(true);
    setError(null);
    assistantRef.current = '';

    try {
      await chatStream(provider, model, userMsg.content, history, (c) => {
        assistantRef.current += c.content;
        setMessages((prev) => {
          const next = [...prev];
          next[next.length - 1] = { role: 'assistant', content: assistantRef.current };
          return next;
        });
      });
    } catch (e) {
      setError(String(e));
    } finally {
      setStreaming(false);
    }
  };

  return (
    <section className="chat">
      <h2>追问</h2>
      <div className="chat-messages">
        {messages.length === 0 && <div className="muted">基于上方会前准备继续追问</div>}
        {messages.map((m, i) => (
          <div key={i} className={`msg ${m.role}`}>
            {m.content}
          </div>
        ))}
        {error && <div className="error">{error}</div>}
      </div>
      <div className="chat-input">
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') send();
          }}
          placeholder="追问关于这个会议…"
          disabled={streaming}
        />
        <button onClick={send} disabled={streaming || !input.trim()}>
          {streaming ? '…' : '发送'}
        </button>
      </div>
    </section>
  );
}
