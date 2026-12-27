import { Sheet } from '@/lib/ui';
import './ChatOverlay.scss';

export function ChatOverlay({ open, onClose, getFallbackFocusTarget, children }) {
  return <div className="chat-overlay">
    <Sheet open={open} onClose={onClose} title="Health Coach" getFallbackFocusTarget={getFallbackFocusTarget}>
      <div className="chat-overlay__body">{children}</div>
    </Sheet>
  </div>;
}

export default ChatOverlay;
