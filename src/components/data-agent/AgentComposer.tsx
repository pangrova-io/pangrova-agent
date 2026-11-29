import { ArrowUp, Database, Square } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { cx } from '../../lib/utils';
import type { DataAgentContext } from '../../types';
import { Button } from '../ui/Button';

export function AgentComposer({
  value,
  onChange,
  onSend,
  onStop,
  running,
  context,
  onOpenContext,
  large = false,
}: {
  value: string;
  onChange: (value: string) => void;
  onSend: () => void;
  onStop: () => void;
  running: boolean;
  context: DataAgentContext;
  onOpenContext: () => void;
  large?: boolean;
}) {
  const textarea = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const element = textarea.current;
    if (!element) return;
    element.style.height = 'auto';
    element.style.height = `${Math.min(element.scrollHeight, large ? 150 : 120)}px`;
  }, [value, large]);

  return (
    <div className={cx('agent-composer', large && 'agent-composer--large', running && 'is-running')}>
      <textarea
        ref={textarea}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && !event.shiftKey) {
            event.preventDefault();
            if (!running && value.trim()) onSend();
          }
        }}
        placeholder="Ask about revenue, customers, anomalies, or the current result…"
        aria-label="Message Data Agent"
        rows={large ? 3 : 2}
      />
      <div className="agent-composer__toolbar">
        <div className="agent-composer__context">
          <button type="button" onClick={onOpenContext} title="Edit analysis context"><Database size={13} /><span>{context.catalog}.{context.schema}</span><small>{context.tableNames.length || 'auto'} tables</small></button>
          <span className="agent-composer__policy">Read-only</span>
        </div>
        <div className="agent-composer__actions">
          <span>Enter to send · Shift+Enter for new line</span>
          {running ? (
            <Button size="sm" variant="danger" icon={Square} onClick={onStop}>Stop</Button>
          ) : (
            <Button size="sm" variant="primary" icon={ArrowUp} disabled={!value.trim()} onClick={onSend} aria-label="Send message">
              Send
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
