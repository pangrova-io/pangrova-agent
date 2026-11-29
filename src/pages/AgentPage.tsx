import {
  Ban,
  Bot,
  Check,
  CheckCircle2,
  Clipboard,
  Database,
  Eye,
  KeyRound,
  LockKeyhole,
  Play,
  Plus,
  RefreshCw,
  Save,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  X,
  XCircle,
} from 'lucide-react';
import { useState } from 'react';
import { useApp } from '../context/AppContext';
import { evaluateAgentPolicy, type AgentPolicyDecision, type AgentPolicyRequest } from '../lib/agentPolicy';
import { cx, formatTime, makeId } from '../lib/utils';
import type { AgentAccessMode, AgentPolicy, AuditDecision } from '../types';
import { Badge } from '../components/ui/Badge';
import { Button, IconButton } from '../components/ui/Button';
import { Field, FormGrid } from '../components/ui/Field';
import { Modal } from '../components/ui/Modal';
import { Toggle } from '../components/ui/Toggle';

function TagInput({ values, onChange, placeholder }: { values: string[]; onChange: (values: string[]) => void; placeholder: string }) {
  const [value, setValue] = useState('');
  const add = () => {
    const next = value.trim().toLowerCase();
    if (next && !values.includes(next)) onChange([...values, next]);
    setValue('');
  };
  return (
    <div className="tag-input">
      {values.map((item) => <span key={item} className="tag-input__tag">{item}<button type="button" aria-label={`Remove ${item}`} onClick={() => onChange(values.filter((valueItem) => valueItem !== item))}><X size={11} /></button></span>)}
      <input
        value={value}
        onChange={(event) => setValue(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ',') {
            event.preventDefault();
            add();
          }
        }}
        onBlur={add}
        placeholder={placeholder}
        aria-label={placeholder}
      />
      <button type="button" aria-label={`Add ${placeholder}`} onClick={add}><Plus size={13} /></button>
    </div>
  );
}

const accessModes: Array<{ id: AgentAccessMode; name: string; detail: string; icon: typeof Ban }> = [
  { id: 'blocked', name: 'Blocked', detail: 'No data access', icon: Ban },
  { id: 'show', name: 'Show in App', detail: 'Open UI, no rows', icon: Eye },
  { id: 'read', name: 'Read', detail: 'Capped read-only', icon: Database },
];

export function AgentPage() {
  const { agentPolicy, setAgentPolicy, connections, audit, addAudit, notify } = useApp();
  const [draft, setDraft] = useState<AgentPolicy>({ ...agentPolicy });
  const [confirmEnable, setConfirmEnable] = useState(false);
  const [tool, setTool] = useState<AgentPolicyRequest['tool']>('query');
  const [target, setTarget] = useState('iceberg.analytics.customers');
  const [sql, setSql] = useState('SELECT customer_id, customer_name, lifetime_value FROM iceberg.analytics.customers LIMIT 100;');
  const [rowEstimate, setRowEstimate] = useState(100);
  const [decision, setDecision] = useState<AgentPolicyDecision>();
  const [tokenSuffix, setTokenSuffix] = useState('7f3a');
  const [auditFilter, setAuditFilter] = useState<'all' | AuditDecision>('all');
  const connection = connections.find((item) => item.id === draft.connectionId);
  const dirty = JSON.stringify(draft) !== JSON.stringify(agentPolicy);
  const filteredAudit = audit.filter((entry) => auditFilter === 'all' || entry.decision === auditFilter);

  const updateDraft = <K extends keyof AgentPolicy>(key: K, value: AgentPolicy[K]) => setDraft((current) => ({ ...current, [key]: value }));

  const requestEnable = (enabled: boolean) => {
    if (enabled) setConfirmEnable(true);
    else updateDraft('enabled', false);
  };

  const savePolicy = () => {
    setAgentPolicy(draft);
    notify({ type: 'success', title: 'Agent policy saved', message: draft.enabled ? 'MCP is enabled with the saved read-only policy.' : 'MCP remains disabled.' });
  };

  const runPolicyCheck = () => {
    const result = evaluateAgentPolicy(draft, connection, { tool, target, sql, rowEstimate });
    setDecision(result);
    addAudit({
      tool,
      decision: result.decision,
      summary: result.reason,
      queryId: result.decision === 'blocked' ? undefined : makeId('demo_agent'),
    });
  };

  const copyConfig = async () => {
    const config = JSON.stringify({
      transport: 'stdio',
      command: 'pangrova-agent',
      args: ['mcp', '--policy', 'local'],
      connection: draft.connectionId,
      mode: draft.mode,
      note: 'The desktop host injects the session token; it is not stored in this config.',
    }, null, 2);
    try {
      await navigator.clipboard.writeText(config);
      notify({ type: 'success', title: 'MCP config copied', message: 'No credential was included.' });
    } catch {
      notify({ type: 'info', title: 'MCP config', message: 'Clipboard access is unavailable in this browser.' });
    }
  };

  return (
    <div className="page agent-page">
      <header className="page-header">
        <div>
          <div className="page-header__title"><h1>MCP Agent</h1><Badge tone={agentPolicy.enabled ? 'success' : 'neutral'} dot>{agentPolicy.enabled ? 'MCP enabled' : 'Default off'}</Badge>{dirty ? <Badge tone="warning">Unsaved changes</Badge> : null}</div>
          <p>Local MCP access with explicit policy, caps, redaction, and audit.</p>
        </div>
        <div className="page-header__actions">
          <Button icon={Save} disabled={!dirty} onClick={savePolicy}>Save policy</Button>
          <Button variant="primary" icon={ShieldCheck} onClick={() => requestEnable(!draft.enabled)}>{draft.enabled ? 'Disable MCP' : 'Enable MCP'}</Button>
        </div>
      </header>

      <div className={cx('agent-status-banner', draft.enabled ? 'is-enabled' : 'is-disabled')}>
        <span className="agent-status-banner__icon">{draft.enabled ? <Bot size={22} /> : <LockKeyhole size={22} />}</span>
        <div><strong>{draft.enabled ? 'MCP is enabled in the draft policy' : 'MCP is disabled by default'}</strong><p>{draft.enabled ? 'Tools can only use the selected read-only connection and the limits below.' : 'No Agent tool can read data until you review the warning and save an enabled policy.'}</p></div>
        <Badge tone={draft.enabled ? 'success' : 'neutral'}>{draft.mode === 'read' ? 'Capped read' : draft.mode === 'show' ? 'Show in App' : 'Blocked'}</Badge>
      </div>

      <div className="agent-layout">
        <div className="agent-main">
          <section className="settings-card policy-card">
            <header className="settings-card__header"><div><span className="eyebrow">Access policy</span><h2>Connection & scope</h2></div><ShieldCheck size={18} /></header>
            <div className="settings-card__body">
              <FormGrid>
                <Field label="MCP connection" hint="Read-only role required">
                  <select className="select" value={draft.connectionId} onChange={(event) => updateDraft('connectionId', event.target.value)}>{connections.map((item) => <option key={item.id} value={item.id}>{item.name}{item.status !== 'connected' ? ' (offline)' : ''}</option>)}</select>
                </Field>
                <Field label="Server role">
                  <div className="readonly-value"><ShieldCheck size={15} /><span>{connection?.readOnlyRole ? 'Read-only role verified' : 'Role not verified'}</span></div>
                </Field>
              </FormGrid>

              <div className="policy-label"><strong>Access mode</strong><span>Show in App never returns rows to the Agent.</span></div>
              <div className="access-mode-grid">
                {accessModes.map((mode) => {
                  const Icon = mode.icon;
                  return <button key={mode.id} type="button" className={cx('access-mode', draft.mode === mode.id && 'is-selected')} onClick={() => updateDraft('mode', mode.id)}><Icon size={18} /><strong>{mode.name}</strong><span>{mode.detail}</span>{draft.mode === mode.id ? <CheckCircle2 size={14} className="access-mode__check" /> : null}</button>;
                })}
              </div>

              <div className="policy-label"><strong>Allowlist</strong><span>Empty lists do not broaden access.</span></div>
              <FormGrid>
                <Field label="Catalogs"><TagInput values={draft.allowedCatalogs} onChange={(values) => updateDraft('allowedCatalogs', values)} placeholder="Add catalog" /></Field>
                <Field label="Schemas"><TagInput values={draft.allowedSchemas} onChange={(values) => updateDraft('allowedSchemas', values)} placeholder="Add schema" /></Field>
              </FormGrid>

              <div className="policy-label"><strong>Limits</strong><span>Applied before data leaves the local host.</span></div>
              <FormGrid>
                <Field label="Maximum rows"><input className="input" type="number" min={1} max={100000} value={draft.maxRows} onChange={(event) => updateDraft('maxRows', Math.max(1, Number(event.target.value)))} /></Field>
                <Field label="Maximum payload" hint="MB"><input className="input" type="number" min={1} max={1024} value={draft.maxBytes} onChange={(event) => updateDraft('maxBytes', Math.max(1, Number(event.target.value)))} /></Field>
                <Field label="Timeout" hint="Seconds"><input className="input" type="number" min={1} max={300} value={draft.timeoutSeconds} onChange={(event) => updateDraft('timeoutSeconds', Math.max(1, Number(event.target.value)))} /></Field>
                <div className="policy-check"><Toggle checked={draft.requireReadOnlyRole} onChange={(value) => updateDraft('requireReadOnlyRole', value)} label="Require read-only role" /><span><strong>Require read-only role</strong><small>Recommended; server RBAC is final.</small></span></div>
              </FormGrid>

              <div className="policy-label"><strong>Redaction</strong><span>Field names are matched before export.</span></div>
              <Field label="Redacted fields"><TagInput values={draft.redactedFields} onChange={(values) => updateDraft('redactedFields', values)} placeholder="Add field name" /></Field>
            </div>
          </section>

          <section className="settings-card policy-test-card">
            <header className="settings-card__header"><div><span className="eyebrow">Policy lab</span><h2>Test a tool call</h2></div><Play size={17} /></header>
            <div className="settings-card__body">
              <FormGrid>
                <Field label="Tool"><select className="select" value={tool} onChange={(event) => setTool(event.target.value as AgentPolicyRequest['tool'])}><option value="schema">schema</option><option value="query">query</option><option value="explain">explain</option><option value="profile">profile</option></select></Field>
                <Field label="Target"><input className="input" value={target} onChange={(event) => setTarget(event.target.value)} spellCheck={false} /></Field>
              </FormGrid>
              <Field label="SQL" hint="Used for query and explain"><textarea className="textarea" rows={4} value={sql} onChange={(event) => setSql(event.target.value)} spellCheck={false} /></Field>
              <div className="policy-test-actions">
                <Field label="Estimated rows"><input className="input" type="number" min={0} max={100000} value={rowEstimate} onChange={(event) => setRowEstimate(Math.max(0, Number(event.target.value)))} /></Field>
                <Button variant="primary" icon={Play} onClick={runPolicyCheck}>Run policy check</Button>
              </div>
              {decision ? (
                <div className={cx('policy-decision', `is-${decision.decision}`)} aria-live="polite">
                  <span>{decision.decision === 'allowed' ? <CheckCircle2 size={20} /> : decision.decision === 'redacted' ? <ShieldAlert size={20} /> : <XCircle size={20} />}</span>
                  <div><Badge tone={decision.decision === 'allowed' ? 'success' : decision.decision === 'redacted' ? 'warning' : 'danger'}>{decision.decision}</Badge><p>{decision.reason}</p>{decision.effectiveRows ? <small>Effective cap: {decision.effectiveRows} rows</small> : null}{decision.redactedFields.length ? <small>Redacted: {decision.redactedFields.join(', ')}</small> : null}</div>
                </div>
              ) : null}
            </div>
          </section>
        </div>

        <aside className="agent-side">
          <section className="settings-card mcp-card">
            <header className="settings-card__header"><div><span className="eyebrow">Local host</span><h2>MCP server</h2></div><Terminal size={17} /></header>
            <div className="settings-card__body">
              <div className="mcp-endpoint"><span className={cx('status-dot', agentPolicy.enabled ? 'status-dot--connected' : 'status-dot--disconnected')} /><div><strong>{agentPolicy.enabled ? 'Listening locally' : 'Not listening'}</strong><code>stdio · pangrova-agent mcp</code></div></div>
              <div className="mcp-token"><div><KeyRound size={14} /><span>Session token</span></div><code>mcp_demo_••••{tokenSuffix}</code><IconButton icon={RefreshCw} label="Rotate demo session token" size="sm" onClick={() => { setTokenSuffix(Math.floor(Math.random() * 65536).toString(16).padStart(4, '0')); notify({ type: 'info', title: 'Demo token rotated', message: 'A desktop host rotates the real token every session.' }); }} /></div>
              <Button icon={Clipboard} onClick={copyConfig}>Copy MCP config</Button>
              <div className="mcp-capabilities"><span>schema</span><span>query</span><span>explain</span><span>profile</span><span className="is-disabled">write</span></div>
            </div>
          </section>

          <section className="egress-warning">
            <ShieldAlert size={20} />
            <div><strong>Data egress warning</strong><p>Read results may be sent to the connected Agent provider. Redaction and caps reduce exposure; they do not replace authorization or user judgment.</p></div>
          </section>

          <section className="settings-card agent-audit-card">
            <header className="settings-card__header"><div><span className="eyebrow">Activity</span><h2>Audit trail</h2></div><Badge tone="neutral">{audit.length}</Badge></header>
            <div className="audit-filters">
              {(['all', 'allowed', 'redacted', 'blocked'] as const).map((filter) => <button key={filter} type="button" className={auditFilter === filter ? 'is-active' : ''} onClick={() => setAuditFilter(filter)}>{filter}</button>)}
            </div>
            <div className="audit-list">
              {filteredAudit.slice(0, 8).map((entry) => (
                <div key={entry.id} className="audit-entry">
                  <span className={cx('audit-entry__marker', `is-${entry.decision}`)}>{entry.decision === 'allowed' ? <Check size={11} /> : entry.decision === 'blocked' ? <X size={11} /> : <Eye size={11} />}</span>
                  <div><div><strong>{entry.tool}</strong><Badge tone={entry.decision === 'allowed' ? 'success' : entry.decision === 'blocked' ? 'danger' : 'warning'}>{entry.decision}</Badge><time>{formatTime(entry.timestamp)}</time></div><p>{entry.summary}</p></div>
                </div>
              ))}
              {filteredAudit.length === 0 ? <p className="muted-copy">No matching audit events.</p> : null}
            </div>
          </section>
        </aside>
      </div>

      <Modal
        open={confirmEnable}
        onClose={() => setConfirmEnable(false)}
        title="Enable local MCP access?"
        description="Agent tools will be able to request data from the selected connection after you save the policy."
        size="sm"
        footer={(<><Button onClick={() => setConfirmEnable(false)}>Cancel</Button><Button variant="primary" icon={ShieldCheck} onClick={() => { updateDraft('enabled', true); setConfirmEnable(false); }}>I understand</Button></>)}
      >
        <div className="enable-warning"><ShieldAlert size={22} /><p>Data may leave this app for the Agent provider. Keep MCP disabled for untrusted prompts, review the allowlist and redaction fields, and use a server-side read-only role.</p></div>
      </Modal>
    </div>
  );
}
