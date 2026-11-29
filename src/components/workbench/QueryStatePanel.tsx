import { Check, Circle, Copy, Database, KeyRound, LoaderCircle, LockKeyhole, ShieldCheck, Timer, Users } from 'lucide-react';
import { useState } from 'react';
import { useApp } from '../../context/AppContext';
import { cx, formatBytes, formatDuration, formatNumber, queryStateLabel } from '../../lib/utils';
import type { QueryState, QueryTab } from '../../types';
import { Badge } from '../ui/Badge';
import { IconButton } from '../ui/Button';

const stages: QueryState[] = ['submitting', 'accepted', 'queued', 'planning', 'scheduling', 'running', 'finishing', 'streaming', 'finished'];

function stateTone(state: QueryState): 'success' | 'warning' | 'danger' | 'info' | 'neutral' {
  if (state === 'finished') return 'success';
  if (['failed', 'result-expired', 'result-claimed'].includes(state)) return 'danger';
  if (state === 'outcome-unknown') return 'warning';
  if (['draft', 'cancelled'].includes(state)) return 'neutral';
  return 'info';
}

export function QueryStatePanel({ tab, onClose }: { tab: QueryTab; onClose: () => void }) {
  const { connections, notify } = useApp();
  const [copied, setCopied] = useState(false);
  const connection = connections.find((item) => item.id === tab.connectionId);
  const currentIndex = stages.indexOf(tab.state);
  const terminalIssue = ['failed', 'outcome-unknown', 'result-expired', 'result-claimed'].includes(tab.state);

  const copyQueryId = async () => {
    if (!tab.queryId) return;
    try {
      await navigator.clipboard.writeText(tab.queryId);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      notify({ type: 'info', title: 'Query ID', message: tab.queryId });
    }
  };

  return (
    <aside className="inspector" aria-label="Query inspector">
      <header className="inspector__header">
        <div><span className="eyebrow">Query</span><h2>Inspector</h2></div>
        <button type="button" className="text-button" onClick={onClose}>Hide</button>
      </header>

      <section className="inspector-section">
        <div className="inspector-section__title">
          <h3>State</h3>
          <Badge tone={stateTone(tab.state)} dot>{queryStateLabel(tab.state)}</Badge>
        </div>
        {tab.queryId ? (
          <div className="query-id">
            <code>{tab.queryId}</code>
            <IconButton icon={copied ? Check : Copy} label="Copy query ID" size="sm" onClick={copyQueryId} />
          </div>
        ) : <p className="muted-copy">A query ID appears after submit.</p>}

        {tab.state === 'draft' ? (
          <div className="inspector-empty"><Circle size={18} /><span>Run the query to inspect its lifecycle.</span></div>
        ) : (
          <ol className={cx('state-timeline', terminalIssue && 'has-issue')}>
            {stages.map((stage, index) => {
              const complete = tab.state === 'finished' || (currentIndex >= 0 && index < currentIndex);
              const current = stage === tab.state;
              return (
                <li key={stage} className={cx(complete && 'is-complete', current && 'is-current')}>
                  <span className="state-timeline__marker">
                    {complete ? <Check size={11} /> : current ? <LoaderCircle className="spin" size={12} /> : <Circle size={9} />}
                  </span>
                  <span>{queryStateLabel(stage)}</span>
                  {current ? <small>now</small> : null}
                </li>
              );
            })}
          </ol>
        )}
        {tab.state === 'cancelling' ? <div className="inspector-note inspector-note--warning">Cancel accepted. Waiting for drained/terminal state.</div> : null}
        {tab.state === 'outcome-unknown' ? <div className="inspector-note inspector-note--warning">Submission outcome is unknown. Recover the receipt; do not resubmit.</div> : null}
      </section>

      <section className="inspector-section">
        <div className="inspector-section__title"><h3>Result owner</h3><LockKeyhole size={14} /></div>
        <div className="owner-card">
          <div className="owner-card__visual" aria-hidden="true">
            <span className={cx(tab.resultOwner === 'shared' && 'is-active')}><Database size={17} /></span>
            <span className="owner-card__line" />
            <span><Users size={15} /></span>
          </div>
          <strong>{tab.resultOwner === 'shared' ? 'One shared cursor' : 'No active cursor'}</strong>
          <p>{tab.resultOwner === 'shared' ? 'UI, export, and Show in App read from the same ResultOwner.' : 'A single owner will claim the Flight ticket when results arrive.'}</p>
          <div className="owner-card__consumers">
            <Badge tone={tab.resultOwner === 'shared' ? 'success' : 'neutral'} dot>UI</Badge>
            <Badge tone={tab.resultOwner === 'shared' ? 'success' : 'neutral'} dot>Export</Badge>
            <Badge tone="neutral">Agent</Badge>
          </div>
        </div>
      </section>

      {tab.result ? (
        <section className="inspector-section">
          <div className="inspector-section__title"><h3>Result</h3><Badge tone="accent">Arrow Flight</Badge></div>
          <dl className="metric-list">
            <div><dt>Rows read</dt><dd>{formatNumber(tab.result.rowsRead)}</dd></div>
            <div><dt>Rows retained</dt><dd>{formatNumber(tab.result.rowsRetained)}</dd></div>
            <div><dt>Payload</dt><dd>{formatBytes(tab.result.bytes)}</dd></div>
            <div><dt>Elapsed</dt><dd>{tab.durationMs ? formatDuration(tab.durationMs) : 'Streaming'}</dd></div>
          </dl>
          {tab.result.truncated ? <p className="inspector-caption">Preview is truncated. Export continues from the shared stream in the desktop client.</p> : null}
        </section>
      ) : null}

      <section className="inspector-section">
        <div className="inspector-section__title"><h3>Connection</h3><ShieldCheck size={14} /></div>
        <dl className="metric-list">
          <div><dt>Environment</dt><dd>{connection?.environment ?? '—'}</dd></div>
          <div><dt>TLS</dt><dd>{connection?.tlsMode === 'insecure' ? 'Local / insecure' : 'System roots'}</dd></div>
          <div><dt>Role</dt><dd>{connection?.readOnlyRole ? 'Read-only' : 'Unverified'}</dd></div>
          <div><dt>Latency</dt><dd>{connection?.latencyMs ? `${connection.latencyMs} ms` : '—'}</dd></div>
        </dl>
        <div className="keychain-ref"><KeyRound size={13} /><span>{connection?.keychainRef ?? 'No Keychain reference'}</span></div>
      </section>

      {tab.profile ? (
        <section className="inspector-section inspector-section--last">
          <div className="inspector-section__title"><h3>Quick profile</h3><Timer size={14} /></div>
          <dl className="metric-list">
            <div><dt>CPU time</dt><dd>{formatDuration(tab.profile.cpuTimeMs)}</dd></div>
            <div><dt>Peak memory</dt><dd>{tab.profile.peakMemoryMb} MB</dd></div>
            <div><dt>Spill</dt><dd>{tab.profile.spilledMb} MB</dd></div>
          </dl>
        </section>
      ) : null}
    </aside>
  );
}
