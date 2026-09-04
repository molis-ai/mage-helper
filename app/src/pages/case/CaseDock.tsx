import { Btn } from '../../components/ui';
import type { WorkbenchChapter } from '../../lib/workbenchChapter';

export function CaseDock({
  chapter,
  status,
  busy,
  talk,
  setTalk,
  onTalk,
  talkPlaceholder,
  talkLabel,
  reply,
  setReply,
  onSubmitReply,
  onShare,
  onToday,
}: {
  chapter: WorkbenchChapter;
  status: string;
  busy: boolean;
  talk: string;
  setTalk: (v: string) => void;
  onTalk: () => void;
  talkPlaceholder: string;
  talkLabel: string;
  reply: string;
  setReply: (v: string) => void;
  onSubmitReply: () => void;
  onShare: () => void;
  onToday: () => void;
}) {
  if (chapter === 'closed' && status === 'resolved') {
    return (
      <div className="fixed-dock">
        <div className="dock-inner">
          <Btn variant="primary" onClick={onShare}>
            生成分享卡
          </Btn>
          <Btn onClick={onToday}>回今天</Btn>
        </div>
      </div>
    );
  }
  if (chapter === 'closed') return null;

  if (chapter === 'follow') {
    return (
      <div className="fixed-dock">
        <div className="dock-inner" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
          <div className="reply-bar">
            <input
              value={reply}
              onChange={(e) => setReply(e.target.value)}
              placeholder="粘贴对方回复…"
            />
            <Btn disabled={busy || !reply.trim()} onClick={onSubmitReply}>
              用这句更新
            </Btn>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="fixed-dock">
      <div className="dock-inner" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
        <div className="reply-bar" data-testid="followup-stream-dock">
          <input
            value={talk}
            onChange={(e) => setTalk(e.target.value)}
            placeholder={talkPlaceholder}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && talk.trim() && !busy) {
                e.preventDefault();
                onTalk();
              }
            }}
          />
          <Btn disabled={busy || !talk.trim()} onClick={onTalk}>
            {busy ? '…' : talkLabel}
          </Btn>
        </div>
      </div>
    </div>
  );
}
