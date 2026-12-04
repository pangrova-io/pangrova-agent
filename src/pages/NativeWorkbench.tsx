import { ChevronLeft, ChevronRight, Database, FileCode2, Play, Square } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Badge } from '../components/ui/Badge';
import { Button, IconButton } from '../components/ui/Button';
import { SqlEditor } from '../components/workbench/SqlEditor';
import { formatBytes } from '../lib/utils';

interface ConnectionProfile {
  host: string;
  port: number;
  database: string;
  user: string;
}

interface Preview {
  columns: string[];
  rows: unknown[][];
  truncated: boolean;
  rowBytes: number;
}

type Outcome = { state: 'finished'; preview: Preview } | { state: 'failed'; detail: string } | { state: 'cancelled' };
type QueryStatus = Outcome | { state: 'ready' | 'running' | 'cancelling' };
interface ActiveRun {
  started: Promise<number>;
  cancellation?: Promise<void>;
}

function errorDetail(error: unknown): string {
  if (typeof error === 'string') return error;
  if (typeof error === 'object' && error !== null && 'message' in error && typeof error.message === 'string') {
    return error.message;
  }
  return 'The native query client returned an error.';
}

function formatCell(value: unknown): string {
  if (value === null) return 'NULL';
  if (typeof value === 'object') {
    if ('base64' in value && typeof value.base64 === 'string' && Object.keys(value).length === 1) {
      return `base64: ${value.base64}`;
    }
    return JSON.stringify(value);
  }
  return String(value);
}

function PreviewTable({ preview }: { preview: Preview }) {
  const [page, setPage] = useState(0);
  const { columns, rows } = preview;
  if (columns.length === 0) return <p className="result-table__empty">The result has no columns.</p>;

  // Keep narrow previews together and bound the number of cells mounted for wide results.
  const pageSize = Math.max(1, Math.floor(1000 / columns.length));
  const start = page * pageSize;
  const pages = Math.ceil(rows.length / pageSize);
  return <div className="result-view">
    <div className="result-table-wrap">
      <table className="result-table" aria-label="Query result rows">
        <thead><tr>{columns.map((column, index) => <th key={index} scope="col">{column}</th>)}</tr></thead>
        <tbody>{rows.slice(start, start + pageSize).map((row, index) => <tr key={start + index}>
          {row.map((value, ordinal) => <td key={ordinal} className={value === null ? 'is-null' : undefined}>{formatCell(value)}</td>)}
        </tr>)}</tbody>
      </table>
    </div>
    {pages > 1 && <nav className="result-pagination" aria-label="Result pages">
      <span>Rows {start + 1}–{Math.min(rows.length, start + pageSize)} of {rows.length}</span>
      <div className="result-pagination__actions">
        <IconButton size="sm" icon={ChevronLeft} label="Previous result page" disabled={page === 0} onClick={() => setPage(page - 1)} />
        <IconButton size="sm" icon={ChevronRight} label="Next result page" disabled={page + 1 >= pages} onClick={() => setPage(page + 1)} />
      </div>
    </nav>}
  </div>;
}

export default function NativeWorkbench({ invoke }: { invoke: NativeInvoke }) {
  const [profile, setProfile] = useState<ConnectionProfile>();
  const [sql, setSql] = useState('');
  const [status, setStatus] = useState<QueryStatus>({ state: 'ready' });
  const activeRun = useRef<ActiveRun | null>(null);

  const requestCancel = useCallback((run: ActiveRun) => {
    // A user can stop (or close the page) before the host returns the new ID.
    run.cancellation ??= run.started
      .then((runId) => invoke<void>('cancel_preview', { runId }))
      // The command can arrive after finish has already collected this ID.
      // The result of finish remains authoritative in either order.
      .catch(() => {});
  }, [invoke]);

  useEffect(() => {
    let mounted = true;
    invoke<ConnectionProfile>('connection_profile').then(
      (value) => { if (mounted) setProfile(value); },
      (error) => { if (mounted) setStatus({ state: 'failed', detail: errorDetail(error) }); },
    );
    return () => {
      mounted = false;
      if (activeRun.current) requestCancel(activeRun.current);
      activeRun.current = null;
    };
  }, [invoke, requestCancel]);

  const runQuery = async () => {
    if (!profile || !sql.trim() || activeRun.current) return;
    const run: ActiveRun = { started: invoke<number>('start_preview', { sql }) };
    activeRun.current = run;
    setStatus({ state: 'running' });
    let outcome: Outcome;
    try {
      const runId = await run.started;
      const preview = await invoke<Preview>('finish_preview', { runId });
      outcome = { state: 'finished', preview };
    } catch (error) {
      outcome = typeof error === 'object' && error !== null && 'code' in error && error.code === 'cancelled'
        ? { state: 'cancelled' }
        : { state: 'failed', detail: errorDetail(error) };
    }
    if (run.cancellation) await run.cancellation;
    if (activeRun.current !== run) return;
    activeRun.current = null;
    setStatus(outcome);
  };

  const cancelQuery = () => {
    if (!activeRun.current || activeRun.current.cancellation) return;
    requestCancel(activeRun.current);
    setStatus({ state: 'cancelling' });
  };

  const busy = status.state === 'running' || status.state === 'cancelling';
  const preview = status.state === 'finished' ? status.preview : undefined;
  const host = profile?.host.includes(':') ? `[${profile.host}]` : profile?.host;

  return (
    <main className="page workbench-page native-workbench" aria-label="Native SQL Workbench">
      <header className="page-header">
        <div className="page-header__title"><h1>Workbench</h1><Badge tone="neutral">PostgreSQL</Badge></div>
        <Badge tone="success" dot>Read-only</Badge>
      </header>
      <section className="editor-card" aria-label="SQL query editor">
        <div className="editor-toolbar">
          <div className="editor-toolbar__file"><FileCode2 size={15} aria-hidden="true" /><strong>SQL query</strong></div>
          <span className="native-workbench__target" aria-label="Connection target">
            <Database size={14} aria-hidden="true" />
            {profile ? `${profile.user}@${host}:${profile.port}/${profile.database}` : status.state === 'failed' ? 'Connection unavailable' : 'Loading connection…'}
          </span>
        </div>
        <SqlEditor value={sql} onChange={setSql} onRun={runQuery} theme="dark" placeholder="SELECT 1;" />
        <div className="editor-footer">
          <span role="status" aria-label="Query status" data-state={status.state}>{status.state[0].toUpperCase() + status.state.slice(1)}</span>
          <div className="editor-footer__actions">
            {busy && <Button size="sm" variant="danger" icon={Square} aria-label="Cancel query" disabled={status.state === 'cancelling'} onClick={cancelQuery}>Cancel</Button>}
            <Button size="sm" variant="primary" icon={Play} aria-label="Run query" disabled={!profile || !sql.trim() || busy} onClick={runQuery}>Run</Button>
          </div>
        </div>
      </section>
      <section className="results-panel" aria-label="Query results">
        <header className="results-panel__header">
          <h2>Results</h2>
          {preview && <div className="results-panel__actions">
            <Badge>{preview.rows.length} {preview.rows.length === 1 ? 'row' : 'rows'}</Badge>
            <Badge>{formatBytes(preview.rowBytes)}</Badge>
            {preview.truncated && <Badge tone="warning">Truncated preview</Badge>}
          </div>}
        </header>
        <div className="results-panel__body">
          {status.state === 'failed' && <p className="workbench-warning" role="alert">{status.detail}</p>}
          {preview && <PreviewTable preview={preview} />}
        </div>
      </section>
    </main>
  );
}
