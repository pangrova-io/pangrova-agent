import {
  AlertCircle,
  BarChart3,
  Database,
  Download,
  Hash,
  LineChart,
  LoaderCircle,
  Pencil,
  Plus,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Table2,
  Trash2,
  TrendingDown,
  TrendingUp,
  Upload,
} from 'lucide-react';
import { useLayoutEffect, useRef, useState } from 'react';
import { useApp } from '../context/AppContext';
import { createWidgetData } from '../data/mockData';
import { cx, dashboardFile, downloadText, formatTime, makeId, parseDashboardFile } from '../lib/utils';
import type { Dashboard, DashboardWidget, WidgetSize, WidgetType } from '../types';
import { Badge } from '../components/ui/Badge';
import { Button, IconButton } from '../components/ui/Button';
import { EmptyState } from '../components/ui/EmptyState';
import { Field } from '../components/ui/Field';
import { Modal } from '../components/ui/Modal';

function WidgetContent({ widget }: { widget: DashboardWidget }) {
  if (widget.status === 'error') {
    return <div className="widget-error"><AlertCircle size={20} /><strong>Widget unavailable</strong><span>{widget.error ?? 'The query failed.'}</span></div>;
  }
  if (widget.status === 'loading') {
    return <div className="widget-loading"><LoaderCircle className="spin" size={22} /><span>Refreshing retained result…</span></div>;
  }
  const data = widget.data;
  if (data.kind === 'metric') {
    const TrendIcon = data.trend === 'down' ? TrendingDown : TrendingUp;
    return (
      <div className="metric-widget">
        <strong>{data.value}</strong>
        <div><Badge tone={data.trend === 'down' ? 'warning' : 'success'}><TrendIcon size={12} />{data.delta ?? '—'}</Badge><span>{data.caption}</span></div>
      </div>
    );
  }
  if (data.kind === 'series') {
    const max = Math.max(...data.values, 1);
    const min = Math.min(...data.values, 0);
    const range = Math.max(1, max - min);
    const points = data.values.map((value, index) => `${(index / Math.max(1, data.values.length - 1)) * 600},${160 - ((value - min) / range) * 130}`).join(' ');
    return (
      <div className="line-widget">
        <svg viewBox="0 0 600 190" role="img" aria-label={`${widget.title} trend`}>
          <defs><linearGradient id={`fill-${widget.id}`} x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="var(--accent)" stopOpacity=".24" /><stop offset="100%" stopColor="var(--accent)" stopOpacity="0" /></linearGradient></defs>
          {[30, 75, 120, 165].map((y) => <line key={y} x1="0" x2="600" y1={y} y2={y} className="chart-grid" />)}
          <polygon points={`0,170 ${points} 600,170`} fill={`url(#fill-${widget.id})`} />
          <polyline points={points} className="chart-line" />
          {data.values.map((value, index) => <circle key={index} cx={(index / Math.max(1, data.values.length - 1)) * 600} cy={160 - ((value - min) / range) * 130} r="3.5" className="chart-point" />)}
        </svg>
        <div className="chart-labels">{data.labels.map((label, index) => <span key={`${label}-${index}`}>{label}</span>)}</div>
      </div>
    );
  }
  if (data.kind === 'bars') {
    const max = Math.max(...data.values, 1);
    return (
      <div className="bars-widget">
        {data.values.map((value, index) => (
          <div key={index} className="bar-item">
            <span>{value}{data.unit}</span>
            <div><i style={{ height: `${Math.max(8, (value / max) * 100)}%` }} /></div>
            <small>{data.labels[index]}</small>
          </div>
        ))}
      </div>
    );
  }
  return (
    <table className="widget-table"><thead><tr>{data.columns.map((column) => <th key={column}>{column}</th>)}</tr></thead><tbody>{data.rows.map((row, index) => <tr key={index}>{row.map((cell, cellIndex) => <td key={cellIndex}>{String(cell)}</td>)}</tr>)}</tbody></table>
  );
}

export function DashboardsPage() {
  const { dashboards, setDashboards, connections, notify, askDataAgent } = useApp();
  const [selectedId, setSelectedId] = useState(dashboards[0]?.id ?? '');
  const [addOpen, setAddOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [type, setType] = useState<WidgetType>('metric');
  const [query, setQuery] = useState('SELECT * FROM iceberg.analytics.daily_metrics LIMIT 100;');
  const [size, setSize] = useState<WidgetSize>('medium');
  const [refreshing, setRefreshing] = useState(false);
  const [renameId, setRenameId] = useState<string>();
  const [renameValue, setRenameValue] = useState('');
  const [deleteWidgetId, setDeleteWidgetId] = useState<string>();
  const fileInput = useRef<HTMLInputElement>(null);
  // File reads can finish in the same React batch. Reserve each ID before appending.
  const dashboardIds = useRef(new Set<string>());
  useLayoutEffect(() => {
    dashboardIds.current = new Set(dashboards.map((item) => item.id));
  }, [dashboards]);

  const dashboard = dashboards.find((item) => item.id === selectedId) ?? dashboards[0];
  const deleteWidgetTarget = dashboard?.widgets.find((widget) => widget.id === deleteWidgetId);

  const updateDashboard = (id: string, update: (current: Dashboard) => Dashboard) => {
    setDashboards((current) => current.map((item) => item.id === id ? update(item) : item));
  };

  const refreshWidget = (widgetId: string) => {
    if (!dashboard) return;
    updateDashboard(dashboard.id, (current) => ({
      ...current,
      widgets: current.widgets.map((widget) => widget.id === widgetId ? { ...widget, status: 'loading', error: undefined } : widget),
    }));
    window.setTimeout(() => {
      updateDashboard(dashboard.id, (current) => ({
        ...current,
        updatedAt: new Date().toISOString(),
        widgets: current.widgets.map((widget) => widget.id === widgetId ? { ...widget, status: 'ready', updatedAt: new Date().toISOString() } : widget),
      }));
    }, 720);
  };

  const refreshAll = () => {
    if (!dashboard || refreshing) return;
    setRefreshing(true);
    updateDashboard(dashboard.id, (current) => ({
      ...current,
      widgets: current.widgets.map((widget) => ({ ...widget, status: 'loading', error: undefined })),
    }));
    window.setTimeout(() => {
      updateDashboard(dashboard.id, (current) => ({
        ...current,
        updatedAt: new Date().toISOString(),
        widgets: current.widgets.map((widget) => ({ ...widget, status: 'ready', updatedAt: new Date().toISOString() })),
      }));
      setRefreshing(false);
      notify({ type: 'success', title: 'Dashboard refreshed', message: 'Each widget kept its own retained result owner.' });
    }, 950);
  };

  const addWidget = () => {
    if (!dashboard || !title.trim() || !query.trim()) return;
    const widget: DashboardWidget = {
      id: makeId('widget'),
      title: title.trim(),
      type,
      query: query.trim(),
      size,
      status: 'ready',
      data: createWidgetData(type),
      updatedAt: new Date().toISOString(),
    };
    updateDashboard(dashboard.id, (current) => ({ ...current, widgets: [...current.widgets, widget], updatedAt: new Date().toISOString() }));
    setAddOpen(false);
    setTitle('');
    notify({ type: 'success', title: 'Widget added', message: `${widget.title} is using a local demo result.` });
  };

  const createDashboard = () => {
    const created: Dashboard = {
      id: makeId('dashboard'),
      name: 'Untitled dashboard',
      description: 'A local, Git-friendly dashboard.',
      connectionId: dashboard?.connectionId ?? connections[0]?.id ?? '',
      widgets: [],
      updatedAt: new Date().toISOString(),
    };
    setDashboards((current) => [...current, created]);
    setSelectedId(created.id);
    setRenameId(created.id);
    setRenameValue(created.name);
  };

  const confirmRename = () => {
    if (!renameId || !renameValue.trim()) return;
    setDashboards((current) => current.map((item) => item.id === renameId ? { ...item, name: renameValue.trim(), updatedAt: new Date().toISOString() } : item));
    setRenameId(undefined);
  };

  const confirmDeleteWidget = () => {
    if (!dashboard || !deleteWidgetId) return;
    updateDashboard(dashboard.id, (current) => ({ ...current, widgets: current.widgets.filter((widget) => widget.id !== deleteWidgetId), updatedAt: new Date().toISOString() }));
    setDeleteWidgetId(undefined);
  };

  const exportDashboard = () => {
    if (!dashboard) return;
    downloadText(`${dashboard.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.dashboard.json`, dashboardFile(dashboard), 'application/json');
    notify({ type: 'success', title: 'Dashboard exported', message: 'Runtime timestamps and credentials were excluded.' });
  };

  const importDashboard = async (file?: File) => {
    if (!file) return;
    try {
      const imported = parseDashboardFile(await file.text());
      setSelectedId(imported.id);
      if (dashboardIds.current.has(imported.id)) {
        notify({ type: 'info', title: 'Dashboard already exists', message: 'Opened the local dashboard and kept its contents.' });
        return;
      }
      dashboardIds.current.add(imported.id);
      if (!connections.some((connection) => connection.id === imported.connectionId)) imported.connectionId = connections[0]?.id ?? '';
      setDashboards((current) => current.some((item) => item.id === imported.id) ? current : [...current, imported]);
      notify({ type: 'success', title: 'Dashboard imported', message: `${imported.widgets.length} widgets validated.` });
    } catch (error) {
      notify({ type: 'error', title: 'Import failed', message: error instanceof Error ? error.message : 'Invalid dashboard file.' });
    }
  };

  if (!dashboard) return null;
  const connection = connections.find((item) => item.id === dashboard.connectionId);

  return (
    <div className="page dashboards-page">
      <header className="page-header">
        <div>
          <div className="page-header__title"><h1>Dashboards</h1><Badge tone="accent">Git-friendly</Badge></div>
          <p>Compose read-only widgets with independent failures and deterministic JSON.</p>
        </div>
        <div className="page-header__actions">
          <Button icon={Sparkles} onClick={() => askDataAgent(`Summarize the ${dashboard?.name ?? 'current'} dashboard and identify the most important trend.`, {
            connectionId: dashboard?.connectionId ?? connections[0]?.id ?? '',
            catalog: 'iceberg',
            schema: 'analytics',
            tableNames: ['events', 'customers', 'orders', 'daily_metrics'],
          })}>Ask Data Agent</Button>
          <input ref={fileInput} className="sr-only" type="file" accept=".json,application/json" aria-label="Import dashboard file" tabIndex={-1} onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = '';
            void importDashboard(file);
          }} />
          <Button icon={Upload} onClick={() => fileInput.current?.click()}>Import</Button>
          <Button icon={Download} onClick={exportDashboard}>Export JSON</Button>
          <Button variant="primary" icon={Plus} onClick={() => setAddOpen(true)}>Add widget</Button>
        </div>
      </header>

      <section className="dashboard-card">
        <div className="dashboard-toolbar">
          <div className="dashboard-identity">
            <span className="dashboard-identity__icon"><BarChart3 size={20} /></span>
            <div>
              <div className="dashboard-title-row">
                <select value={dashboard.id} onChange={(event) => setSelectedId(event.target.value)} aria-label="Select dashboard">
                  {dashboards.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                </select>
                <IconButton icon={Pencil} label="Rename dashboard" size="sm" onClick={() => { setRenameId(dashboard.id); setRenameValue(dashboard.name); }} />
              </div>
              <p>{dashboard.description}</p>
            </div>
          </div>
          <div className="dashboard-toolbar__actions">
            <Badge tone="neutral"><Database size={12} />{connection?.name ?? 'No connection'}</Badge>
            <Badge tone="success"><ShieldCheck size={12} />Read-only</Badge>
            <Button size="sm" icon={Plus} onClick={createDashboard}>New</Button>
            <Button size="sm" icon={RefreshCw} loading={refreshing} onClick={refreshAll}>Refresh all</Button>
          </div>
        </div>

        <div className="dashboard-meta">
          <span>{dashboard.widgets.length} widgets</span>
          <span>Updated {formatTime(dashboard.updatedAt)}</span>
          <span>Connection aliases only · no credentials</span>
        </div>

        {dashboard.widgets.length ? (
          <div className="widget-grid">
            {dashboard.widgets.map((widget) => {
              const Icon = widget.type === 'metric' ? Hash : widget.type === 'line' ? LineChart : widget.type === 'bars' ? BarChart3 : Table2;
              return (
                <article key={widget.id} className={cx('dashboard-widget', `dashboard-widget--${widget.size}`)} title={widget.query}>
                  <header className="dashboard-widget__header">
                    <div><Icon size={14} /><h3>{widget.title}</h3></div>
                    <div>
                      <IconButton icon={RefreshCw} label={`Refresh ${widget.title}`} size="sm" loading={widget.status === 'loading'} onClick={() => refreshWidget(widget.id)} />
                      <IconButton icon={Trash2} label={`Remove ${widget.title}`} size="sm" onClick={() => setDeleteWidgetId(widget.id)} />
                    </div>
                  </header>
                  <div className="dashboard-widget__body"><WidgetContent widget={widget} /></div>
                  <footer className="dashboard-widget__footer"><code>{widget.query.replace(/\s+/g, ' ')}</code>{widget.updatedAt ? <span>{formatTime(widget.updatedAt)}</span> : null}</footer>
                </article>
              );
            })}
          </div>
        ) : (
          <EmptyState icon={BarChart3} title="Build this dashboard" description="Add a metric, trend, bar chart, or table widget. Every widget runs as an independent read-only query." action={<Button variant="primary" icon={Plus} onClick={() => setAddOpen(true)}>Add first widget</Button>} />
        )}

        <div className="dashboard-footer"><ShieldCheck size={14} /><span>Widget failure is isolated. Exported JSON contains stable IDs, layout, and SQL—never runtime data, timestamps, or secrets.</span></div>
      </section>

      <Modal open={Boolean(renameId)} onClose={() => setRenameId(undefined)} title="Rename dashboard" description="Use a stable, descriptive name for Git-friendly exports." size="sm" footer={(<><Button onClick={() => setRenameId(undefined)}>Cancel</Button><Button variant="primary" icon={Pencil} disabled={!renameValue.trim()} onClick={confirmRename}>Save name</Button></>)}><Field label="Dashboard name"><input className="input" value={renameValue} onChange={(event) => setRenameValue(event.target.value)} autoFocus /></Field></Modal>
      <Modal open={Boolean(deleteWidgetId)} onClose={() => setDeleteWidgetId(undefined)} title="Remove widget?" description="The widget definition will be removed from this dashboard." size="sm" footer={(<><Button onClick={() => setDeleteWidgetId(undefined)}>Cancel</Button><Button variant="danger" icon={Trash2} onClick={confirmDeleteWidget}>Remove widget</Button></>)}><p className="confirm-copy"><strong>{deleteWidgetTarget?.title}</strong> will be removed. The underlying saved SQL is not affected.</p></Modal>

      <Modal
        open={addOpen}
        onClose={() => setAddOpen(false)}
        title="Add dashboard widget"
        description="The demo attaches a clearly labeled local result. A desktop build will bind this definition to a read-only query."
        size="md"
        footer={(<><Button onClick={() => setAddOpen(false)}>Cancel</Button><Button variant="primary" icon={Plus} disabled={!title.trim() || !query.trim()} onClick={addWidget}>Add widget</Button></>)}
      >
        <div className="widget-form">
          <Field label="Widget title"><input className="input" value={title} onChange={(event) => setTitle(event.target.value)} placeholder="Weekly active users" autoFocus /></Field>
          <div className="form-grid">
            <Field label="Visualization"><select className="select" value={type} onChange={(event) => setType(event.target.value as WidgetType)}><option value="metric">Metric</option><option value="line">Line chart</option><option value="bars">Bar chart</option><option value="table">Table</option></select></Field>
            <Field label="Grid size"><select className="select" value={size} onChange={(event) => setSize(event.target.value as WidgetSize)}><option value="small">Small · 3 columns</option><option value="medium">Medium · 5 columns</option><option value="large">Large · 8 columns</option></select></Field>
          </div>
          <Field label="Read-only SQL"><textarea className="textarea" rows={5} value={query} onChange={(event) => setQuery(event.target.value)} spellCheck={false} /></Field>
          <div className="info-strip"><ShieldCheck size={15} /><span>Write SQL is rejected. The server-side read-only role remains the authorization boundary.</span></div>
        </div>
      </Modal>
    </div>
  );
}
