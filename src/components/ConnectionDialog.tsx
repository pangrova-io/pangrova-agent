import {
  Check,
  CheckCircle2,
  ChevronRight,
  Circle,
  KeyRound,
  LoaderCircle,
  Pencil,
  PlugZap,
  Plus,
  Server,
  ShieldCheck,
  Trash2,
  XCircle,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useApp } from '../context/AppContext';
import { cx, formatTime, makeId } from '../lib/utils';
import type { AuthType, Connection, Environment } from '../types';
import { Badge } from './ui/Badge';
import { Button, IconButton } from './ui/Button';
import { Field, FormGrid } from './ui/Field';
import { Modal } from './ui/Modal';

const testSteps = ['DNS', 'TCP', 'TLS', 'Auth', 'Health'];

function blankConnection(): Connection {
  return {
    id: makeId('conn'),
    name: '',
    coordinatorUrls: ['https://coordinator.example.com'],
    defaultCatalog: 'iceberg',
    defaultSchema: 'analytics',
    authType: 'Bearer',
    environment: 'Development',
    tlsMode: 'system',
    readOnlyRole: true,
    status: 'disconnected',
    color: '#a78bfa',
  };
}

export function ConnectionDialog({
  open,
  onClose,
  initialConnectionId,
}: {
  open: boolean;
  onClose: () => void;
  initialConnectionId?: string;
}) {
  const {
    connections,
    setConnections,
    activeTab,
    updateTab,
    queryTabs,
    savedQueries,
    dashboards,
    notify,
  } = useApp();
  const [selectedId, setSelectedId] = useState(initialConnectionId ?? connections[0]?.id ?? '');
  const [mode, setMode] = useState<'list' | 'edit'>('list');
  const [form, setForm] = useState<Connection>(blankConnection);
  const [secret, setSecret] = useState('');
  const [query, setQuery] = useState('');
  const [testingId, setTestingId] = useState<string>();
  const [testState, setTestState] = useState<'idle' | 'testing' | 'success' | 'error'>('idle');
  const [testStep, setTestStep] = useState(-1);
  const [formError, setFormError] = useState('');
  const timers = useRef<number[]>([]);

  useEffect(() => {
    if (open) {
      setSelectedId(initialConnectionId ?? connections[0]?.id ?? '');
      setMode('list');
      setQuery('');
      setSecret('');
      setFormError('');
      setTestState('idle');
      setTestStep(-1);
    }
  }, [open, initialConnectionId]);

  useEffect(() => () => timers.current.forEach((timer) => window.clearTimeout(timer)), []);

  const clearTestTimers = () => {
    timers.current.forEach((timer) => window.clearTimeout(timer));
    timers.current = [];
  };

  const startEdit = (connection?: Connection) => {
    clearTestTimers();
    setForm(connection ? { ...connection, coordinatorUrls: [...connection.coordinatorUrls] } : blankConnection());
    setSecret('');
    setFormError('');
    setTestState('idle');
    setTestStep(-1);
    setMode('edit');
  };

  const updateForm = <K extends keyof Connection>(key: K, value: Connection[K]) => {
    setForm((current) => ({ ...current, [key]: value }));
    setFormError('');
  };

  const testFormConnection = () => {
    if (!form.name.trim()) {
      setFormError('Enter a connection name before testing.');
      return;
    }
    if (!form.coordinatorUrls[0]?.trim()) {
      setFormError('Enter a coordinator URL before testing.');
      return;
    }
    clearTestTimers();
    setTestState('testing');
    setTestStep(0);
    testSteps.slice(1).forEach((_, index) => {
      timers.current.push(window.setTimeout(() => setTestStep(index + 1), (index + 1) * 320));
    });
    timers.current.push(window.setTimeout(() => {
      setTestState('success');
      setTestStep(testSteps.length);
    }, testSteps.length * 320 + 180));
  };

  const testListConnection = (connection: Connection) => {
    clearTestTimers();
    setTestingId(connection.id);
    timers.current.push(window.setTimeout(() => {
      setConnections((current) => current.map((item) => item.id === connection.id
        ? { ...item, status: 'connected', latencyMs: 16 + Math.floor(Math.random() * 38) }
        : item));
      setTestingId(undefined);
      notify({ type: 'success', title: 'Connection test passed', message: `${connection.name} responded to the demo health check.` });
    }, 1100));
  };

  const saveConnection = () => {
    if (!form.name.trim()) {
      setFormError('Connection name is required.');
      return;
    }
    if (!form.coordinatorUrls[0]?.trim()) {
      setFormError('Coordinator URL is required.');
      return;
    }
    const exists = connections.some((connection) => connection.id === form.id);
    const saved: Connection = {
      ...form,
      name: form.name.trim(),
      coordinatorUrls: form.coordinatorUrls.map((url) => url.trim()).filter(Boolean),
      status: testState === 'success' ? 'connected' : form.status,
      latencyMs: testState === 'success' ? 24 : form.latencyMs,
      keychainRef: form.keychainRef ?? `keychain://pangrova/${form.id}`,
    };
    setConnections((current) => exists
      ? current.map((connection) => connection.id === saved.id ? saved : connection)
      : [...current, saved]);
    setSecret('');
    notify({
      type: 'success',
      title: exists ? 'Connection updated' : 'Connection added',
      message: 'No secret was written to browser storage.',
    });
    onClose();
  };

  const useConnection = (connection: Connection) => {
    if (activeTab && ['submitting', 'accepted', 'queued', 'planning', 'scheduling', 'running', 'finishing', 'streaming', 'cancelling'].includes(activeTab.state)) {
      notify({ type: 'warning', title: 'Query is still active', message: 'Cancel or finish the query before switching its connection.' });
      return;
    }
    if (activeTab) {
      updateTab(activeTab.id, {
        connectionId: connection.id,
        catalog: connection.defaultCatalog,
        schema: connection.defaultSchema,
        result: undefined,
        profile: undefined,
        resultOwner: 'idle',
        state: 'draft',
        notice: undefined,
      });
    }
    onClose();
  };

  const removeConnection = (connection: Connection) => {
    const inUse = queryTabs.some((tab) => tab.connectionId === connection.id)
      || savedQueries.some((query) => query.connectionId === connection.id)
      || dashboards.some((dashboard) => dashboard.connectionId === connection.id);
    if (inUse) {
      notify({ type: 'warning', title: 'Connection is in use', message: 'Move or remove the referencing queries and dashboards first.' });
      return;
    }
    setConnections((current) => current.filter((item) => item.id !== connection.id));
    if (selectedId === connection.id) setSelectedId(connections.find((item) => item.id !== connection.id)?.id ?? '');
  };

  const filtered = connections.filter((connection) => connection.name.toLowerCase().includes(query.toLowerCase()));

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={mode === 'list' ? 'Connections' : form.name ? `Edit ${form.name}` : 'New connection'}
      description={mode === 'list'
        ? 'Connections store endpoints and Keychain references, never credentials.'
        : 'Test each layer independently. Secrets are discarded when this demo closes.'}
      size="lg"
      footer={mode === 'list' ? (
        <>
          <span className="modal__footer-note"><ShieldCheck size={14} /> Local-first connection metadata</span>
          <Button variant="primary" icon={Plus} onClick={() => startEdit()}>Add connection</Button>
        </>
      ) : (
        <>
          <Button onClick={() => setMode('list')}>Back</Button>
          <div className="modal__footer-actions">
            <Button icon={PlugZap} loading={testState === 'testing'} onClick={testFormConnection}>Test connection</Button>
            <Button variant="primary" icon={Check} onClick={saveConnection}>Save connection</Button>
          </div>
        </>
      )}
    >
      {mode === 'list' ? (
        <div className="connection-list">
          <div className="connection-list__toolbar">
            <input
              className="input"
              type="search"
              placeholder="Filter connections"
              aria-label="Filter connections"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
            <Badge tone="neutral">{connections.length} configured</Badge>
          </div>
          <div className="connection-list__items">
            {filtered.map((connection) => (
              <article key={connection.id} className={cx('connection-card', selectedId === connection.id && 'is-selected')}>
                <button type="button" className="connection-card__main" onClick={() => setSelectedId(connection.id)}>
                  <span className="connection-card__icon" style={{ '--connection-color': connection.color } as React.CSSProperties}>
                    <Server size={18} aria-hidden="true" />
                  </span>
                  <span className="connection-card__identity">
                    <strong>{connection.name}</strong>
                    <span>{connection.coordinatorUrls[0]}</span>
                  </span>
                  <span className="connection-card__badges">
                    <Badge tone={connection.environment === 'Production' ? 'warning' : 'neutral'}>{connection.environment}</Badge>
                    <Badge tone={connection.status === 'connected' ? 'success' : 'neutral'} dot>
                      {testingId === connection.id ? 'Testing' : connection.status}
                    </Badge>
                  </span>
                  <ChevronRight size={16} className="connection-card__chevron" aria-hidden="true" />
                </button>
                <div className="connection-card__details">
                  <span><KeyRound size={13} /> {connection.keychainRef ?? 'No Keychain reference'}</span>
                  <span><ShieldCheck size={13} /> {connection.readOnlyRole ? 'Read-only role' : 'Role not verified'}</span>
                  {connection.latencyMs ? <span>{connection.latencyMs} ms</span> : null}
                </div>
                <div className="connection-card__actions">
                  <Button size="sm" icon={PlugZap} loading={testingId === connection.id} onClick={() => testListConnection(connection)}>Test</Button>
                  <Button size="sm" icon={Pencil} onClick={() => startEdit(connection)}>Edit</Button>
                  <Button size="sm" variant="ghost" onClick={() => useConnection(connection)}>Use</Button>
                  <IconButton size="sm" icon={Trash2} label={`Remove ${connection.name}`} onClick={() => removeConnection(connection)} />
                </div>
              </article>
            ))}
          </div>
          <div className="info-strip">
            <KeyRound size={16} aria-hidden="true" />
            <span>The web demo never receives a real password, bearer token, or private key. A desktop build will write secrets directly to macOS Keychain.</span>
          </div>
        </div>
      ) : (
        <div className="connection-form">
          <FormGrid>
            <Field label="Display name">
              <input className="input" value={form.name} onChange={(event) => updateForm('name', event.target.value)} placeholder="Warehouse production" autoFocus />
            </Field>
            <Field label="Environment">
              <select className="select" value={form.environment} onChange={(event) => updateForm('environment', event.target.value as Environment)}>
                <option>Development</option>
                <option>Staging</option>
                <option>Production</option>
              </select>
            </Field>
            <Field label="Coordinator URL" className="span-2">
              <input className="input" value={form.coordinatorUrls[0] ?? ''} onChange={(event) => updateForm('coordinatorUrls', [event.target.value])} placeholder="https://coordinator.example.com" spellCheck={false} />
            </Field>
            <Field label="Default catalog">
              <input className="input" value={form.defaultCatalog} onChange={(event) => updateForm('defaultCatalog', event.target.value)} />
            </Field>
            <Field label="Default schema">
              <input className="input" value={form.defaultSchema} onChange={(event) => updateForm('defaultSchema', event.target.value)} />
            </Field>
            <Field label="Authentication">
              <select className="select" value={form.authType} onChange={(event) => updateForm('authType', event.target.value as AuthType)}>
                <option>Bearer</option>
                <option>Basic</option>
                <option>mTLS</option>
              </select>
            </Field>
            <Field label="TLS mode">
              <select className="select" value={form.tlsMode} onChange={(event) => updateForm('tlsMode', event.target.value as Connection['tlsMode'])}>
                <option value="system">System roots</option>
                <option value="pinned">Pinned certificate</option>
                <option value="insecure">Insecure / local only</option>
              </select>
            </Field>
          </FormGrid>

          <div className="secret-field">
            <div>
              <strong>Credential handoff</strong>
              <p>For demo testing only. This value is not saved or sent anywhere.</p>
            </div>
            <input className="input" type="password" value={secret} onChange={(event) => setSecret(event.target.value)} placeholder={form.authType === 'Basic' ? 'Password' : 'Token or private-key passphrase'} aria-label="Demo credential" autoComplete="off" />
          </div>

          <label className="check-row">
            <input type="checkbox" checked disabled />
            <span><strong>Require a server-side read-only role</strong><small>Client policy is not a replacement for server authorization.</small></span>
          </label>

          {formError ? <div className="inline-error"><XCircle size={15} />{formError}</div> : null}

          <div className="connection-test" aria-live="polite">
            <div className="connection-test__header">
              <strong>Connection test</strong>
              {testState === 'success' ? <Badge tone="success"><CheckCircle2 size={12} /> Healthy</Badge> : null}
              {testState === 'testing' ? <Badge tone="info"><LoaderCircle className="spin" size={12} /> Testing</Badge> : null}
              {testState === 'idle' ? <span>Not tested</span> : null}
            </div>
            <div className="connection-test__steps">
              {testSteps.map((step, index) => {
                const complete = testState === 'success' || index < testStep;
                const current = testState === 'testing' && index === testStep;
                return (
                  <div key={step} className={cx('test-step', complete && 'is-complete', current && 'is-current')}>
                    <span>{complete ? <Check size={12} /> : current ? <LoaderCircle className="spin" size={12} /> : <Circle size={10} />}</span>
                    <strong>{step}</strong>
                    <small>{complete ? 'OK' : current ? 'Checking' : 'Pending'}</small>
                  </div>
                );
              })}
            </div>
            {testState === 'success' ? <p className="connection-test__success">All layers passed at {formatTime(new Date().toISOString())}. Save to keep this connection.</p> : null}
          </div>
        </div>
      )}
    </Modal>
  );
}
