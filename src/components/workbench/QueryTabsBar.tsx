import { Plus, X } from 'lucide-react';
import { cx, queryStateLabel } from '../../lib/utils';
import type { QueryTab } from '../../types';
import { IconButton } from '../ui/Button';

export function QueryTabsBar({
  tabs,
  activeTabId,
  onSelect,
  onClose,
  onNew,
}: {
  tabs: QueryTab[];
  activeTabId: string;
  onSelect: (id: string) => void;
  onClose: (id: string) => void;
  onNew: () => void;
}) {
  return (
    <div className="query-tabs" role="tablist" aria-label="Query tabs">
      <div className="query-tabs__scroll">
        {tabs.map((tab) => {
          const active = tab.id === activeTabId;
          const running = !['draft', 'finished', 'cancelled', 'failed', 'outcome-unknown', 'result-expired', 'result-claimed'].includes(tab.state);
          return (
            <div key={tab.id} className={cx('query-tab', active && 'is-active')}>
              <button
                type="button"
                role="tab"
                aria-selected={active}
                className="query-tab__select"
                onClick={() => onSelect(tab.id)}
                title={`${tab.title} · ${queryStateLabel(tab.state)}`}
              >
                <span className={cx('query-tab__state', running && 'is-running', tab.state === 'failed' && 'is-error')} aria-hidden="true" />
                <span>{tab.title}</span>
              </button>
              <IconButton icon={X} label={`Close ${tab.title}`} size="sm" className="query-tab__close" onClick={() => onClose(tab.id)} />
            </div>
          );
        })}
      </div>
      <IconButton icon={Plus} label="New query tab" size="sm" className="query-tabs__add" onClick={onNew} />
    </div>
  );
}
