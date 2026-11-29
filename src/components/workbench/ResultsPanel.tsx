import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Braces,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  CircleStop,
  Clock3,
  Download,
  FileJson,
  ListFilter,
  LoaderCircle,
  MessageSquareText,
  Play,
  RefreshCw,
  RotateCcw,
  Table2,
  Timer,
  XCircle,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useApp } from '../../context/AppContext';
import { cx, formatBytes, formatDuration, formatNumber, formatTime, queryStateLabel } from '../../lib/utils';
import type { QueryResult, QueryTab } from '../../types';
import { Badge } from '../ui/Badge';
import { Button, ButtonGroup, IconButton } from '../ui/Button';
import { EmptyState } from '../ui/EmptyState';

type ResultView = 'table' | 'json' | 'detail';
type PanelTab = 'results' | 'profile' | 'messages';

function displayValue(value: unknown): string {
  if (value === null || value === undefined) return 'NULL';
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  return String(value);
}

function ResultTable({
  result,
  pageSize,
  view,
  onViewChange,
}: {
  result: QueryResult;
  pageSize: number;
  view: ResultView;
  onViewChange: (view: ResultView) => void;
}) {
  const [filter, setFilter] = useState('');
  const [page, setPage] = useState(1);
  const [sort, setSort] = useState<{ key: string; direction: 'asc' | 'desc' }>();
  const [selectedIndex, setSelectedIndex] = useState(0);

  const rows = useMemo(() => {
    const normalized = filter.trim().toLowerCase();
    const filtered = normalized
      ? result.rows.filter((row) => Object.values(row).some((value) => displayValue(value).toLowerCase().includes(normalized)))
      : [...result.rows];
    if (sort) {
      filtered.sort((a, b) => {
        const left = a[sort.key];
        const right = b[sort.key];
        if (left === right) return 0;
        if (left === null) return 1;
        if (right === null) return -1;
        const comparison = typeof left === 'number' && typeof right === 'number'
          ? left - right
          : displayValue(left).localeCompare(displayValue(right), undefined, { numeric: true });
        return sort.direction === 'asc' ? comparison : -comparison;
      });
    }
    return filtered;
  }, [filter, result.rows, sort]);

  const pageCount = Math.max(1, Math.ceil(rows.length / pageSize));
  const safePage = Math.min(page, pageCount);
  const pageRows = rows.slice((safePage - 1) * pageSize, safePage * pageSize);
  const selectedRow = pageRows[selectedIndex] ?? pageRows[0];

  useEffect(() => setPage(1), [filter, sort, result]);
  useEffect(() => setSelectedIndex(0), [safePage]);
  useEffect(() => {
    if (selectedIndex >= pageRows.length) setSelectedIndex(0);
  }, [pageRows.length, selectedIndex]);

  const changeSort = (key: string) => {
    setSort((current) => current?.key === key
      ? { key, direction: current.direction === 'asc' ? 'desc' : 'asc' }
      : { key, direction: 'asc' });
  };

  return (
    <div className="result-view">
      <div className="result-toolbar">
        <ButtonGroup>
          <Button size="sm" variant={view === 'table' ? 'secondary' : 'ghost'} icon={Table2} className={view === 'table' ? 'is-pressed' : ''} onClick={() => onViewChange('table')}>Table</Button>
          <Button size="sm" variant={view === 'json' ? 'secondary' : 'ghost'} icon={Braces} className={view === 'json' ? 'is-pressed' : ''} onClick={() => onViewChange('json')}>JSON</Button>
          <Button size="sm" variant={view === 'detail' ? 'secondary' : 'ghost'} icon={FileJson} className={view === 'detail' ? 'is-pressed' : ''} onClick={() => onViewChange('detail')}>Row detail</Button>
        </ButtonGroup>
        <div className="result-toolbar__right">
          <label className="inline-search">
            <ListFilter size={13} aria-hidden="true" />
            <input value={filter} onChange={(event) => setFilter(event.target.value)} placeholder="Filter retained rows" aria-label="Filter retained rows" />
          </label>
          <Badge tone="neutral">{formatNumber(rows.length)} retained</Badge>
        </div>
      </div>

      {view === 'table' ? (
        <>
          <div className="result-table-wrap">
            <table className="result-table">
              <thead>
                <tr>
                  <th className="result-table__row-number" aria-label="Row number">#</th>
                  {result.columns.map((column) => (
                    <th key={column.name}>
                      <button type="button" onClick={() => changeSort(column.name)}>
                        <span>{column.name}</span>
                        <small>{column.type}</small>
                        {sort?.key === column.name
                          ? sort.direction === 'asc' ? <ArrowUp size={11} /> : <ArrowDown size={11} />
                          : <ArrowUpDown size={11} />}
                      </button>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {pageRows.map((row, rowIndex) => (
                  <tr
                    key={`${safePage}-${rowIndex}`}
                    className={selectedIndex === rowIndex ? 'is-selected' : ''}
                    tabIndex={0}
                    aria-selected={selectedIndex === rowIndex}
                    onClick={() => setSelectedIndex(rowIndex)}
                    onDoubleClick={() => onViewChange('detail')}
                    onKeyDown={(event) => {
                      if (event.key === ' ') {
                        event.preventDefault();
                        setSelectedIndex(rowIndex);
                      }
                      if (event.key === 'Enter') {
                        event.preventDefault();
                        setSelectedIndex(rowIndex);
                        onViewChange('detail');
                      }
                    }}
                  >
                    <td className="result-table__row-number">{(safePage - 1) * pageSize + rowIndex + 1}</td>
                    {result.columns.map((column) => {
                      const value = row[column.name];
                      return (
                        <td key={column.name} className={cx(value === null && 'is-null', typeof value === 'number' && 'is-number')} title={displayValue(value)}>
                          {displayValue(value)}
                        </td>
                      );
                    })}
                  </tr>
                ))}
                {pageRows.length === 0 ? (
                  <tr><td colSpan={result.columns.length + 1}><div className="result-table__empty">No retained rows match this filter.</div></td></tr>
                ) : null}
              </tbody>
            </table>
          </div>
          <div className="result-pagination">
            <span>
              {rows.length ? `${formatNumber((safePage - 1) * pageSize + 1)}–${formatNumber(Math.min(safePage * pageSize, rows.length))}` : '0'} of {formatNumber(rows.length)}
              <span className="result-pagination__note"> · local preview only</span>
            </span>
            <div>
              <IconButton icon={ChevronLeft} label="Previous result page" size="sm" disabled={safePage <= 1} onClick={() => setPage((value) => Math.max(1, value - 1))} />
              <span>Page {safePage} / {pageCount}</span>
              <IconButton icon={ChevronRight} label="Next result page" size="sm" disabled={safePage >= pageCount} onClick={() => setPage((value) => Math.min(pageCount, value + 1))} />
            </div>
          </div>
        </>
      ) : null}

      {view === 'json' ? (
        <pre className="json-view">{JSON.stringify(pageRows, null, 2)}</pre>
      ) : null}

      {view === 'detail' ? (
        <div className="row-detail">
          <div className="row-detail__header">
            <div><span className="eyebrow">Retained row</span><h3>Row {(safePage - 1) * pageSize + selectedIndex + 1}</h3></div>
            <Badge tone="neutral">No requery</Badge>
          </div>
          <dl>
            {result.columns.map((column) => (
              <div key={column.name}>
                <dt>{column.name}<small>{column.type}</small></dt>
                <dd className={cx(selectedRow?.[column.name] === null && 'is-null')}>{displayValue(selectedRow?.[column.name])}</dd>
              </div>
            ))}
          </dl>
        </div>
      ) : null}
    </div>
  );
}

function QueryProgress({ tab }: { tab: QueryTab }) {
  const steps = ['Submit', 'Queue', 'Plan', 'Schedule', 'Run', 'Finish', 'Stream'];
  const stateIndex: Record<string, number> = {
    submitting: 0,
    accepted: 1,
    queued: 1,
    planning: 2,
    scheduling: 3,
    running: 4,
    finishing: 5,
    streaming: 6,
    cancelling: 4,
  };
  const current = stateIndex[tab.state] ?? 0;
  return (
    <div className="query-progress">
      <div className="query-progress__orb"><LoaderCircle className="spin" size={28} /></div>
      <Badge tone={tab.state === 'cancelling' ? 'warning' : 'info'} dot>{queryStateLabel(tab.state)}</Badge>
      <h3>{tab.state === 'cancelling' ? 'Waiting for the query to drain' : 'Query in progress'}</h3>
      <p>{tab.state === 'cancelling' ? 'Cancel accepted is not the same as terminal. The UI will keep observing state.' : 'Pangrova is coordinating the query. Results will appear when the single Flight cursor is claimed.'}</p>
      <div className="query-progress__steps">
        {steps.map((step, index) => (
          <div key={step} className={cx(index < current && 'is-complete', index === current && 'is-current')}>
            <span>{index < current ? <CheckCircle2 size={14} /> : index === current ? <LoaderCircle className="spin" size={14} /> : <span className="step-dot" />}</span>
            <small>{step}</small>
          </div>
        ))}
      </div>
      {tab.queryId ? <code className="query-progress__id">{tab.queryId}</code> : null}
    </div>
  );
}

function ProfileView({ tab }: { tab: QueryTab }) {
  const profile = tab.profile;
  if (!profile) return <EmptyState compact icon={Timer} title="No profile yet" description="Profile data appears after the query finishes." />;
  const maxStage = Math.max(...profile.stages.map((stage) => stage.durationMs));
  return (
    <div className="profile-view">
      <div className="profile-metrics">
        <div><span>Wall time</span><strong>{formatDuration(profile.wallTimeMs)}</strong><small>end-to-end</small></div>
        <div><span>CPU time</span><strong>{formatDuration(profile.cpuTimeMs)}</strong><small>across workers</small></div>
        <div><span>Rows read</span><strong>{formatNumber(profile.rowsRead)}</strong><small>{formatNumber(profile.rowsReturned)} returned</small></div>
        <div><span>Peak memory</span><strong>{profile.peakMemoryMb} MB</strong><small>{profile.spilledMb} MB spilled</small></div>
      </div>
      <div className="profile-chart">
        <div className="profile-chart__header">
          <div><span className="eyebrow">Execution</span><h3>Stage timeline</h3></div>
          <Badge tone="neutral">{profile.attempts} attempt · {profile.stages.reduce((sum, stage) => sum + stage.workers, 0)} worker slots</Badge>
        </div>
        <div className="profile-stages">
          {profile.stages.map((stage) => (
            <div key={stage.name} className="profile-stage">
              <span className="profile-stage__name">{stage.name}</span>
              <div className="profile-stage__track">
                <span style={{ width: `${Math.max(4, (stage.durationMs / maxStage) * 100)}%`, marginLeft: `${(stage.startMs / Math.max(profile.wallTimeMs, maxStage)) * 72}%` }} />
              </div>
              <strong>{formatDuration(stage.durationMs)}</strong>
              <small>{formatNumber(stage.rows)} rows</small>
            </div>
          ))}
        </div>
      </div>
      <div className="profile-footer">
        <span><Clock3 size={13} /> Demo profile generated from the mock query</span>
        <span>Shuffle {profile.shuffleMb} MB</span>
        <span>Missing metrics are shown as unavailable, never estimated.</span>
      </div>
    </div>
  );
}

function MessagesView({ tab }: { tab: QueryTab }) {
  if (!tab.submittedAt) {
    return <EmptyState compact icon={MessageSquareText} title="No query messages" description="Submission, state, and recovery events will appear here." />;
  }
  const submitted = new Date(tab.submittedAt).getTime();
  const events = [
    { label: 'SQL submitted with a stable idempotency key', offset: 0, tone: 'info' },
    { label: 'Coordinator accepted the query', offset: 260, tone: 'success' },
    { label: 'Query queued for scheduling', offset: 580, tone: 'info' },
    { label: 'Plan and worker assignment completed', offset: 1160, tone: 'success' },
    { label: 'Result cursor claimed by the shared ResultOwner', offset: 2320, tone: 'success' },
  ];
  if (tab.error) events.push({ label: tab.error, offset: tab.durationMs ?? 900, tone: 'warning' });
  if (tab.notice) events.push({ label: tab.notice, offset: (tab.durationMs ?? 900) + 80, tone: 'info' });
  return (
    <div className="messages-view">
      {events.map((event, index) => (
        <div key={`${event.label}-${index}`} className="message-event">
          <span className={cx('message-event__dot', `is-${event.tone}`)} />
          <time>{formatTime(new Date(submitted + event.offset).toISOString())}</time>
          <p>{event.label}</p>
        </div>
      ))}
    </div>
  );
}

function IssueState({ tab, onRun, onRecover }: { tab: QueryTab; onRun: () => void; onRecover: () => void }) {
  const unknown = tab.state === 'outcome-unknown';
  const cancelled = tab.state === 'cancelled';
  const Icon = unknown || cancelled ? AlertTriangle : XCircle;
  const title = unknown ? 'Submission outcome unknown' : cancelled ? 'Query cancelled' : tab.state === 'result-expired' ? 'Result expired' : tab.state === 'result-claimed' ? 'Result already claimed' : 'Query failed';
  return (
    <div className="issue-state">
      <span className={cx('issue-state__icon', unknown || cancelled ? 'is-warning' : 'is-error')}><Icon size={24} /></span>
      <Badge tone={unknown || cancelled ? 'warning' : 'danger'}>{queryStateLabel(tab.state)}</Badge>
      <h3>{title}</h3>
      <p>{tab.error ?? tab.notice ?? 'The query did not produce a result.'}</p>
      {unknown ? (
        <div className="issue-state__actions">
          <Button variant="primary" icon={RefreshCw} onClick={onRecover}>Check receipt</Button>
          <Button icon={Play} onClick={onRun}>Start new query</Button>
        </div>
      ) : (
        <div className="issue-state__actions">
          <Button variant="primary" icon={RotateCcw} onClick={onRun}>Run as new query</Button>
        </div>
      )}
      {unknown ? <small className="issue-state__note">Recovery never resubmits automatically and never replays a consumed cursor.</small> : null}
    </div>
  );
}

export function ResultsPanel({
  tab,
  onExport,
  onRun,
  onRecover,
}: {
  tab: QueryTab;
  onExport: () => void;
  onRun: () => void;
  onRecover: () => void;
}) {
  const { settings } = useApp();
  const [panelTab, setPanelTab] = useState<PanelTab>('results');
  const [resultView, setResultView] = useState<ResultView>('table');
  const active = ['submitting', 'accepted', 'queued', 'planning', 'scheduling', 'running', 'finishing', 'streaming', 'cancelling'].includes(tab.state);
  const issue = ['failed', 'outcome-unknown', 'cancelled', 'result-expired', 'result-claimed'].includes(tab.state);

  useEffect(() => {
    setPanelTab('results');
    setResultView('table');
  }, [tab.id, tab.queryId]);

  return (
    <section className="results-panel" aria-label="Query results">
      <header className="results-panel__header">
        <div className="results-tabs" role="tablist" aria-label="Query detail panels">
          <button type="button" role="tab" aria-selected={panelTab === 'results'} className={panelTab === 'results' ? 'is-active' : ''} onClick={() => setPanelTab('results')}><Table2 size={14} />Results</button>
          <button type="button" role="tab" aria-selected={panelTab === 'profile'} className={panelTab === 'profile' ? 'is-active' : ''} onClick={() => setPanelTab('profile')}><Timer size={14} />Profile</button>
          <button type="button" role="tab" aria-selected={panelTab === 'messages'} className={panelTab === 'messages' ? 'is-active' : ''} onClick={() => setPanelTab('messages')}><MessageSquareText size={14} />Messages</button>
        </div>
        <div className="results-panel__actions">
          {tab.result ? (
            <>
              <Badge tone="neutral">{formatNumber(tab.result.rowsRead)} read</Badge>
              <Badge tone="neutral">{formatBytes(tab.result.bytes)}</Badge>
              {tab.result.truncated ? <Badge tone="warning">Truncated preview</Badge> : null}
            </>
          ) : null}
          <Button size="sm" variant="primary" icon={Download} disabled={!tab.result || active} onClick={onExport}>Export</Button>
        </div>
      </header>

      <div className="results-panel__body">
        {panelTab === 'profile' ? <ProfileView tab={tab} /> : null}
        {panelTab === 'messages' ? <MessagesView tab={tab} /> : null}
        {panelTab === 'results' ? (
          <>
            {tab.state === 'draft' ? (
              <EmptyState icon={Play} title="Ready to query" description="Run the SQL above to inspect state, stream results, and open the profile." action={<Button variant="primary" icon={Play} onClick={onRun}>Run query</Button>} />
            ) : null}
            {active && !tab.result ? <QueryProgress tab={tab} /> : null}
            {active && tab.result ? (
              <>
                <div className="streaming-banner"><LoaderCircle className="spin" size={14} /><span>Streaming retained preview. UI and export share this ResultOwner.</span><Badge tone="info">Live</Badge></div>
                <ResultTable result={tab.result} pageSize={settings.pageSize} view={resultView} onViewChange={setResultView} />
              </>
            ) : null}
            {issue ? <IssueState tab={tab} onRun={onRun} onRecover={onRecover} /> : null}
            {tab.state === 'finished' && !tab.result ? (
              <EmptyState icon={CircleStop} title="Result not available" description={tab.notice ?? 'This query is terminal, but no result stream is available in the demo.'} action={<Button variant="primary" icon={Play} onClick={onRun}>Run new query</Button>} />
            ) : null}
            {tab.state === 'finished' && tab.result ? <ResultTable result={tab.result} pageSize={settings.pageSize} view={resultView} onViewChange={setResultView} /> : null}
          </>
        ) : null}
      </div>
    </section>
  );
}
