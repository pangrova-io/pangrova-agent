import {
  Bookmark,
  Clock3,
  Copy,
  FolderOpen,
  Play,
  Plus,
  Search,
  Trash2,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { useApp } from '../context/AppContext';
import { formatDate, formatDuration, formatNumber, formatTime, queryStateLabel } from '../lib/utils';
import { Badge } from '../components/ui/Badge';
import { Button, IconButton } from '../components/ui/Button';
import { EmptyState } from '../components/ui/EmptyState';
import { Modal } from '../components/ui/Modal';

export function SavedPage() {
  const {
    savedQueries,
    setSavedQueries,
    history,
    connections,
    newQuery,
    openSavedQuery,
    openQuery,
    duplicateSavedQuery,
    notify,
  } = useApp();
  const [tab, setTab] = useState<'history' | 'saved'>('history');
  const [query, setQuery] = useState('');
  const [tag, setTag] = useState('all');
  const [pendingDelete, setPendingDelete] = useState<string>();

  const tags = useMemo(() => Array.from(new Set(savedQueries.flatMap((item) => item.tags))).sort(), [savedQueries]);
  const filtered = useMemo(() => savedQueries.filter((item) => {
    const matchesQuery = `${item.name} ${item.sql}`.toLowerCase().includes(query.toLowerCase());
    return matchesQuery && (tag === 'all' || item.tags.includes(tag));
  }), [query, savedQueries, tag]);
  const filteredHistory = useMemo(() => history.filter((item) => item.sql.toLowerCase().includes(query.toLowerCase())), [history, query]);
  const deleteTarget = savedQueries.find((item) => item.id === pendingDelete);

  const remove = () => {
    if (!pendingDelete) return;
    setSavedQueries((current) => current.filter((item) => item.id !== pendingDelete));
    setPendingDelete(undefined);
    notify({ type: 'info', title: 'Saved query removed' });
  };

  return (
    <div className="page saved-page">
      <header className="page-header">
        <div>
          <div className="page-header__title"><h1>History</h1><Badge tone="neutral">Local activity</Badge></div>
          <p>Reusable SQL and query receipts, stored without credentials.</p>
        </div>
        <div className="page-header__actions">
          <Button icon={Plus} onClick={() => newQuery()}>New query</Button>
          <Button variant="primary" icon={Play} onClick={() => openQuery('SELECT * FROM iceberg.analytics.events LIMIT 100;', { title: 'Quick query' })}>Quick query</Button>
        </div>
      </header>

      <div className="summary-grid summary-grid--three">
        <div className="summary-card"><span className="summary-card__icon"><Bookmark size={18} /></span><div><span>Saved queries</span><strong>{savedQueries.length}</strong><small>Across {tags.length} tags</small></div></div>
        <div className="summary-card"><span className="summary-card__icon"><Clock3 size={18} /></span><div><span>Recent runs</span><strong>{history.length}</strong><small>Receipts retained locally</small></div></div>
        <div className="summary-card"><span className="summary-card__icon"><FolderOpen size={18} /></span><div><span>Connections referenced</span><strong>{new Set(savedQueries.map((item) => item.connectionId)).size}</strong><small>No secrets in saved SQL</small></div></div>
      </div>

      <section className="library-card">
        <div className="library-toolbar">
          <div className="segmented-tabs" role="tablist" aria-label="Library sections">
            <button type="button" role="tab" aria-selected={tab === 'history'} className={tab === 'history' ? 'is-active' : ''} onClick={() => setTab('history')}>History <span>{history.length}</span></button>
            <button type="button" role="tab" aria-selected={tab === 'saved'} className={tab === 'saved' ? 'is-active' : ''} onClick={() => setTab('saved')}>Saved queries <span>{savedQueries.length}</span></button>
          </div>
          <label className="inline-search inline-search--large"><Search size={14} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={tab === 'saved' ? 'Search name or SQL' : 'Search history SQL'} aria-label={tab === 'saved' ? 'Search saved queries' : 'Search query history'} /></label>
        </div>

        {tab === 'saved' ? (
          <>
            <div className="filter-chips">
              <button type="button" className={tag === 'all' ? 'is-active' : ''} onClick={() => setTag('all')}>All</button>
              {tags.map((item) => <button key={item} type="button" className={tag === item ? 'is-active' : ''} onClick={() => setTag(item)}>{item}</button>)}
            </div>
            {filtered.length ? (
              <div className="saved-list">
                {filtered.map((item) => {
                  const connection = connections.find((connectionItem) => connectionItem.id === item.connectionId);
                  return (
                    <article key={item.id} className="saved-item">
                      <button type="button" className="saved-item__main" onClick={() => openSavedQuery(item)}>
                        <span className="saved-item__icon"><Bookmark size={17} /></span>
                        <span className="saved-item__content">
                          <strong>{item.name}</strong>
                          <code>{item.sql.replace(/\s+/g, ' ').trim()}</code>
                          <span className="saved-item__meta">
                            <span>{connection?.name ?? 'Missing connection'}</span>
                            <span>{item.catalog}.{item.schema}</span>
                            <span>Updated {formatDate(item.updatedAt)} · {formatTime(item.updatedAt)}</span>
                          </span>
                        </span>
                      </button>
                      <div className="saved-item__side">
                        <div className="saved-item__tags">{item.tags.map((itemTag) => <Badge key={itemTag} tone="neutral">{itemTag}</Badge>)}</div>
                        <div className="saved-item__actions">
                          <IconButton icon={Play} label={`Open ${item.name}`} size="sm" onClick={() => openSavedQuery(item)} />
                          <IconButton icon={Copy} label={`Duplicate ${item.name}`} size="sm" onClick={() => { duplicateSavedQuery(item.id); notify({ type: 'success', title: 'Query duplicated' }); }} />
                          <IconButton icon={Trash2} label={`Delete ${item.name}`} size="sm" onClick={() => setPendingDelete(item.id)} />
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            ) : <EmptyState icon={Search} title="No saved queries found" description="Change the filter or save a query from the Workbench." action={<Button onClick={() => { setQuery(''); setTag('all'); }}>Clear filters</Button>} />}
          </>
        ) : (
          filteredHistory.length ? (
            <div className="history-table-wrap">
              <table className="data-table history-table">
                <thead><tr><th>Started</th><th>SQL</th><th>Connection</th><th>State</th><th>Duration</th><th>Rows</th><th aria-label="Actions"></th></tr></thead>
                <tbody>
                  {filteredHistory.map((item) => {
                    const connection = connections.find((connectionItem) => connectionItem.id === item.connectionId);
                    const tone = item.state === 'finished' ? 'success' : item.state === 'cancelled' ? 'neutral' : item.state === 'outcome-unknown' ? 'warning' : 'danger';
                    return (
                      <tr key={item.id}>
                        <td><time title={formatDate(item.startedAt)}>{formatDate(item.startedAt)} · {formatTime(item.startedAt)}</time></td>
                        <td><code className="table-sql" title={item.sql}>{item.sql}</code>{item.queryId ? <small className="table-query-id">{item.queryId}</small> : null}</td>
                        <td>{connection?.name ?? 'Missing'}</td>
                        <td><Badge tone={tone} dot>{queryStateLabel(item.state)}</Badge></td>
                        <td>{formatDuration(item.durationMs)}</td>
                        <td>{formatNumber(item.rowsRead)}</td>
                        <td><IconButton icon={Play} label={`Open history query ${item.queryId ?? item.id}`} size="sm" onClick={() => openQuery(item.sql, { title: 'History query', connectionId: item.connectionId })} /></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : <EmptyState icon={Clock3} title="No matching history" description="Run a query in the Workbench to create a local receipt." />
        )}
      </section>

      <Modal
        open={Boolean(pendingDelete)}
        onClose={() => setPendingDelete(undefined)}
        title="Delete saved query?"
        description="This removes the local copy. Running queries are not affected."
        size="sm"
        footer={(<><Button onClick={() => setPendingDelete(undefined)}>Cancel</Button><Button variant="danger" icon={Trash2} onClick={remove}>Delete query</Button></>)}
      >
        <p className="confirm-copy"><strong>{deleteTarget?.name}</strong> will be removed from this browser.</p>
      </Modal>
    </div>
  );
}
