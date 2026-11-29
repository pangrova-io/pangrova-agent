import {
  Activity,
  Check,
  Download,
  HardDrive,
  KeyRound,
  Laptop,
  Moon,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Sun,
  Trash2,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { useApp } from '../context/AppContext';
import { cx, downloadText, formatBytes, storageSize } from '../lib/utils';
import type { AppSettings, ThemePreference } from '../types';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { Modal } from '../components/ui/Modal';
import { Toggle } from '../components/ui/Toggle';

const themes: Array<{ id: ThemePreference; name: string; detail: string; icon: typeof Moon }> = [
  { id: 'dark', name: 'Dark', detail: 'Low-light focus', icon: Moon },
  { id: 'light', name: 'Light', detail: 'Bright workspace', icon: Sun },
  { id: 'system', name: 'System', detail: 'Follow macOS', icon: Laptop },
];

export function SettingsPage() {
  const {
    settings,
    setSettings,
    connections,
    savedQueries,
    dashboards,
    history,
    audit,
    dataAgentPreferences,
    setDataAgentPreferences,
    resetDemo,
    notify,
  } = useApp();
  const [resetOpen, setResetOpen] = useState(false);
  const storage = useMemo(() => storageSize(), [connections, savedQueries, dashboards, history, audit, settings]);

  const update = <K extends keyof AppSettings>(key: K, value: AppSettings[K]) => setSettings((current) => ({ ...current, [key]: value }));

  const exportDiagnostics = () => {
    const payload = {
      app: 'Pangrova Studio interface demo',
      version: '0.1.0',
      generatedAt: new Date().toISOString(),
      platform: navigator.platform,
      theme: settings.theme,
      counts: {
        connections: connections.length,
        savedQueries: savedQueries.length,
        dashboards: dashboards.length,
        historyEntries: history.length,
        auditEntries: audit.length,
      },
      privacy: {
        includesSql: false,
        includesCredentials: false,
        includesEndpoints: false,
      },
      limitations: [
        'Mock query runtime; no Pangrova cluster is contacted.',
        'Data Agent uses a local deterministic provider; no model API is contacted.',
        'CSV and JSONL export the retained preview only.',
        'Arrow IPC and Parquet require the native desktop writer.',
        'macOS Keychain is not available in the browser demo.',
      ],
    };
    downloadText('pangrova-diagnostics.json', JSON.stringify(payload, null, 2), 'application/json');
    notify({ type: 'success', title: 'Diagnostics exported', message: 'SQL, endpoints, and credentials were excluded.' });
  };

  return (
    <div className="page settings-page">
      <header className="page-header">
        <div>
          <div className="page-header__title"><h1>Settings</h1><Badge tone="neutral">Local preferences</Badge></div>
          <p>Appearance, workflow safeguards, local data, and diagnostics.</p>
        </div>
        <div className="page-header__actions"><Button icon={Download} onClick={exportDiagnostics}>Export diagnostics</Button></div>
      </header>

      <div className="settings-layout">
        <div className="settings-main">
          <section className="settings-card">
            <header className="settings-card__header"><div><span className="eyebrow">Appearance</span><h2>Theme & density</h2></div><Sun size={18} /></header>
            <div className="settings-card__body">
              <div className="theme-grid">
                {themes.map((theme) => {
                  const Icon = theme.icon;
                  return <button key={theme.id} type="button" className={cx('theme-option', settings.theme === theme.id && 'is-selected')} onClick={() => update('theme', theme.id)}><span className={cx('theme-preview', `theme-preview--${theme.id}`)}><i /><i /><i /></span><span><Icon size={15} /><strong>{theme.name}</strong><small>{theme.detail}</small></span>{settings.theme === theme.id ? <Check size={15} className="theme-option__check" /> : null}</button>;
                })}
              </div>
              <div className="setting-row">
                <div><strong>Interface density</strong><span>Compact mode reduces vertical spacing in lists and toolbars.</span></div>
                <div className="segmented-control"><button type="button" className={settings.density === 'comfortable' ? 'is-active' : ''} onClick={() => update('density', 'comfortable')}>Comfortable</button><button type="button" className={settings.density === 'compact' ? 'is-active' : ''} onClick={() => update('density', 'compact')}>Compact</button></div>
              </div>
              <div className="setting-row"><div><strong>Reduce motion</strong><span>Disable non-essential transitions and animated status indicators.</span></div><Toggle checked={settings.reduceMotion} onChange={(value) => update('reduceMotion', value)} label="Reduce motion" /></div>
            </div>
          </section>

          <section className="settings-card">
            <header className="settings-card__header"><div><span className="eyebrow">Workbench</span><h2>Workflow safeguards</h2></div><ShieldCheck size={18} /></header>
            <div className="settings-card__body">
              <div className="setting-row"><div><strong>Autosave drafts</strong><span>Persist SQL and context locally. Runtime results are never restored as replayable cursors.</span></div><Toggle checked={settings.autoSaveDrafts} onChange={(value) => update('autoSaveDrafts', value)} label="Autosave drafts" /></div>
              <div className="setting-row"><div><strong>Confirm before closing a running query</strong><span>Prevents accidental local cancellation. Closing a tab does not cancel the server query.</span></div><Toggle checked={settings.confirmRunningClose} onChange={(value) => update('confirmRunningClose', value)} label="Confirm running query close" /></div>
              <div className="setting-row"><div><strong>Default result page size</strong><span>Pagination applies only to the retained preview.</span></div><select className="select select--compact" value={settings.pageSize} onChange={(event) => update('pageSize', Number(event.target.value))}><option value={25}>25 rows</option><option value={50}>50 rows</option><option value={100}>100 rows</option></select></div>
              <div className="shortcut-list"><span><kbd>⌘</kbd> + <kbd>Enter</kbd> Run query</span><span><kbd>⌘</kbd> + <kbd>S</kbd> Save query</span><span><kbd>Esc</kbd> Close dialog</span></div>
            </div>
          </section>

          <section className="settings-card">
            <header className="settings-card__header"><div><span className="eyebrow">Data Agent</span><h2>Analysis preferences</h2></div><Sparkles size={18} /></header>
            <div className="settings-card__body">
              <div className="setting-row"><div><strong>Response style</strong><span>Concise answers lead with evidence; detailed answers include next steps.</span></div><select className="select select--compact" value={dataAgentPreferences.responseStyle} onChange={(event) => setDataAgentPreferences((current) => ({ ...current, responseStyle: event.target.value as typeof current.responseStyle }))}><option value="concise">Concise</option><option value="detailed">Detailed</option></select></div>
              <div className="setting-row"><div><strong>Analysis row budget</strong><span>Caps generated SQL and preview work.</span></div><select className="select select--compact" value={dataAgentPreferences.rowLimit} onChange={(event) => setDataAgentPreferences((current) => ({ ...current, rowLimit: Number(event.target.value) }))}><option value={100}>100 rows</option><option value={500}>500 rows</option><option value={1000}>1,000 rows</option><option value={5000}>5,000 rows</option></select></div>
              <div className="setting-row"><div><strong>Include schema context</strong><span>Use visible columns and table metadata during analysis.</span></div><Toggle checked={dataAgentPreferences.includeSchema} onChange={(value) => setDataAgentPreferences((current) => ({ ...current, includeSchema: value }))} label="Include schema context" /></div>
              <div className="setting-row"><div><strong>Redact sensitive fields</strong><span>Mask configured field names before output leaves the local host.</span></div><Toggle checked={dataAgentPreferences.redactSensitive} onChange={(value) => setDataAgentPreferences((current) => ({ ...current, redactSensitive: value }))} label="Redact sensitive fields" /></div>
            </div>
          </section>

          <section className="settings-card">
            <header className="settings-card__header"><div><span className="eyebrow">Privacy</span><h2>Local data & Keychain</h2></div><KeyRound size={18} /></header>
            <div className="settings-card__body">
              <div className="storage-card"><span className="storage-card__icon"><HardDrive size={20} /></span><div><strong>{formatBytes(storage)} used locally</strong><span>{connections.length} connections · {savedQueries.length} saved queries · {dashboards.length} dashboards</span></div><Badge tone="success">No cloud sync</Badge></div>
              <div className="keychain-card"><div><KeyRound size={17} /><span><strong>macOS Keychain</strong><small>Desktop target: passwords, bearer tokens, and private keys stay in Keychain.</small></span></div><Badge tone="warning">Unavailable in web demo</Badge></div>
              <p className="settings-note">The browser demo stores only connection metadata and Keychain references. It never asks for or persists a real credential.</p>
            </div>
          </section>
        </div>

        <aside className="settings-side">
          <section className="settings-card about-card">
            <header className="settings-card__header"><div><span className="eyebrow">About</span><h2>Pangrova Studio</h2></div><Badge tone="accent">v0.1.0</Badge></header>
            <div className="settings-card__body">
              <div className="about-brand"><span className="brand__mark brand__mark--official"><img src="/pangrova-logo.png" alt="" /></span><div><strong>Local SQL workbench</strong><span>Interface demo · mock runtime</span></div></div>
              <dl className="metric-list"><div><dt>Frontend</dt><dd>React + TypeScript</dd></div><div><dt>Build</dt><dd>Vite</dd></div><div><dt>Desktop target</dt><dd>Tauri 2 + Rust</dd></div><div><dt>Server changes</dt><dd>None</dd></div></dl>
              <div className="about-limitations"><strong>Demo boundary</strong><p>No live cluster, model provider, native Keychain, Arrow writer, Parquet writer, or MCP process is connected.</p></div>
            </div>
          </section>

          <section className="settings-card contract-card">
            <header className="settings-card__header"><div><span className="eyebrow">Product contract</span><h2>Non-negotiable behavior</h2></div><Activity size={17} /></header>
            <div className="settings-card__body">
              <ul><li><Check size={13} />One ResultOwner per query</li><li><Check size={13} />No automatic resubmit after timeout</li><li><Check size={13} />Cancel accepted waits for drained</li><li><Check size={13} />Read-only is enforced server-side</li><li><Check size={13} />Unsupported formats are disabled</li><li><Check size={13} />Status is never communicated by color alone</li></ul>
            </div>
          </section>

          <section className="settings-card danger-card">
            <header className="settings-card__header"><div><span className="eyebrow">Reset</span><h2>Restore demo data</h2></div><Trash2 size={17} /></header>
            <div className="settings-card__body"><p>Remove local changes and restore the original connections, queries, dashboards, policy, and settings.</p><Button variant="danger" icon={RotateCcw} onClick={() => setResetOpen(true)}>Reset demo</Button></div>
          </section>
        </aside>
      </div>

      <Modal open={resetOpen} onClose={() => setResetOpen(false)} title="Reset all demo data?" description="This cannot be undone. The original sample workspace will be restored." size="sm" footer={(<><Button onClick={() => setResetOpen(false)}>Cancel</Button><Button variant="danger" icon={Trash2} onClick={() => { resetDemo(); setResetOpen(false); }}>Reset everything</Button></>)}>
        <p className="confirm-copy">Local drafts, saved queries, dashboards, connections, audit events, and preferences will be replaced.</p>
      </Modal>
    </div>
  );
}
