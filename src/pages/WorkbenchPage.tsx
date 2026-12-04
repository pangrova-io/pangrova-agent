import {
  ChevronDown,
  Clock3,
  FileCode2,
  FlaskConical,
  LockKeyhole,
  PanelRightClose,
  PanelRightOpen,
  Play,
  Plus,
  Save,
  Sparkles,
  Square,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useApp } from '../context/AppContext';
import { useMediaQuery } from '../hooks/usePersistentState';
import { demoCatalogs } from '../data/mockData';
import { cx, formatTime, isQueryActive } from '../lib/utils';
import { Button } from '../components/ui/Button';
import { Badge } from '../components/ui/Badge';
import { ExportDialog } from '../components/workbench/ExportDialog';
import { Explorer } from '../components/workbench/Explorer';
import { QueryStatePanel } from '../components/workbench/QueryStatePanel';
import { QueryTabsBar } from '../components/workbench/QueryTabsBar';
import { ResultsPanel } from '../components/workbench/ResultsPanel';
import { SaveQueryDialog } from '../components/workbench/SaveQueryDialog';
import { SqlEditor } from '../components/workbench/SqlEditor';

export function WorkbenchPage() {
  const {
    activeTab,
    activeTabId,
    setActiveTabId,
    queryTabs,
    connections,
    settings,
    newQuery,
    openQuery,
    updateTab,
    requestCloseTab,
    runQuery,
    cancelQuery,
    recoverQuery,
    simulateScenario,
    askDataAgent,
  } = useApp();
  const [inspectorOpen, setInspectorOpen] = useState(() => window.innerWidth > 1250);
  const [saveOpen, setSaveOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [viewportHeight, setViewportHeight] = useState(() => window.innerHeight);
  const editorMax = Math.min(380, Math.max(270, viewportHeight - 490));
  const defaultEditorHeight = Math.min(340, editorMax, Math.max(270, Math.round(viewportHeight * 0.36)));
  const [editorHeight, setEditorHeight] = useState(defaultEditorHeight);
  const resizeRef = useRef<{ startY: number; startHeight: number } | undefined>(undefined);
  const narrowInspector = useMediaQuery('(max-width: 1250px)');

  useEffect(() => {
    const onResize = () => setViewportHeight(window.innerHeight);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  useEffect(() => {
    setEditorHeight((value) => Math.max(270, Math.min(value, editorMax)));
  }, [editorMax]);

  const running = activeTab ? isQueryActive(activeTab.state) : false;
  const clampEditorHeight = (value: number) => Math.max(270, Math.min(editorMax, value));
  const connection = connections.find((item) => item.id === activeTab?.connectionId);
  const catalog = demoCatalogs.find((item) => item.name === activeTab?.catalog) ?? demoCatalogs[0];
  const schemas = catalog?.schemas ?? [];

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey)) return;
      if (event.key === 'Enter' && activeTab) {
        event.preventDefault();
        runQuery(activeTab.id);
      }
      if (event.key.toLowerCase() === 's' && activeTab) {
        event.preventDefault();
        setSaveOpen(true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeTab, runQuery]);

  if (!activeTab) return null;

  const changeConnection = (id: string) => {
    const next = connections.find((item) => item.id === id);
    if (!next) return;
    updateTab(activeTab.id, {
      connectionId: id,
      catalog: next.defaultCatalog,
      schema: next.defaultSchema,
      state: 'draft',
      result: undefined,
      profile: undefined,
      resultOwner: 'idle',
      queryId: undefined,
      notice: undefined,
      error: undefined,
    });
  };

  const changeCatalog = (name: string) => {
    const next = demoCatalogs.find((item) => item.name === name);
    updateTab(activeTab.id, { catalog: name, schema: next?.schemas[0]?.name ?? '' });
  };

  const previewTable = (sql: string) => {
    openQuery(sql, {
      title: 'Table preview',
      connectionId: activeTab.connectionId,
      catalog: activeTab.catalog,
      schema: activeTab.schema,
    });
  };

  return (
    <div className="page workbench-page">
      <header className="page-header">
        <div>
          <div className="page-header__title"><h1>Workbench</h1><Badge tone="success" dot>Read-only</Badge></div>
          <p>Explore metadata, run SQL, inspect execution, and share one result stream.</p>
        </div>
        <div className="page-header__actions">
          <Button icon={Sparkles} onClick={() => askDataAgent(
            activeTab.result ? 'Explain the current query result and highlight the most important patterns.' : 'Help me analyze this SQL and suggest improvements.',
            {
              connectionId: activeTab.connectionId,
              catalog: activeTab.catalog,
              schema: activeTab.schema,
              tableNames: demoCatalogs.find((catalog) => catalog.name === activeTab.catalog)?.schemas.find((schema) => schema.name === activeTab.schema)?.tables.map((table) => table.name) ?? [],
              sql: activeTab.sql || undefined,
              queryId: activeTab.queryId,
              resultSummary: activeTab.result ? { rowsRead: activeTab.result.rowsRead, rowsRetained: activeTab.result.rowsRetained, truncated: activeTab.result.truncated } : undefined,
            },
          )}>Ask Data Agent</Button>
          <Button icon={inspectorOpen ? PanelRightClose : PanelRightOpen} onClick={() => setInspectorOpen((value) => !value)}>{inspectorOpen ? 'Hide inspector' : 'Show inspector'}</Button>
          <Button variant="primary" icon={Plus} onClick={() => newQuery()}>New query</Button>
        </div>
      </header>

      <div className={cx('workbench-grid', !inspectorOpen && 'inspector-hidden', narrowInspector && inspectorOpen && 'inspector-overlay')}>
        <Explorer onPreview={previewTable} />
        <div className="workbench-center">
          <QueryTabsBar
            tabs={queryTabs}
            activeTabId={activeTabId}
            onSelect={setActiveTabId}
            onClose={requestCloseTab}
            onNew={() => newQuery()}
          />

          {connection?.status !== 'connected' ? (
            <div className="workbench-warning"><LockKeyhole size={14} /><span>This connection is offline. The query will not be submitted.</span></div>
          ) : null}

          <section className="editor-card" aria-label="SQL query editor" style={{ height: `${editorHeight}px` }}>
            <div className="context-bar">
              <label><span>Connection</span><select value={activeTab.connectionId} onChange={(event) => changeConnection(event.target.value)} disabled={running}>{connections.map((item) => <option key={item.id} value={item.id}>{item.name}{item.status !== 'connected' ? ' (offline)' : ''}</option>)}</select></label>
              <label><span>Catalog</span><select value={activeTab.catalog} onChange={(event) => changeCatalog(event.target.value)} disabled={running}>{demoCatalogs.map((item) => <option key={item.name}>{item.name}</option>)}</select></label>
              <label><span>Schema</span><select value={activeTab.schema} onChange={(event) => updateTab(activeTab.id, { schema: event.target.value })} disabled={running}>{schemas.map((item) => <option key={item.name}>{item.name}</option>)}</select></label>
              <div className="context-bar__badges">
                <Badge tone={connection?.environment === 'Production' ? 'warning' : 'neutral'}>{connection?.environment ?? 'Unknown'}</Badge>
                <Badge tone="success"><LockKeyhole size={11} /> Server read-only</Badge>
              </div>
            </div>

            <div className="editor-toolbar">
              <div className="editor-toolbar__file"><FileCode2 size={15} /><strong>{activeTab.title}</strong>{activeTab.state !== 'draft' ? <Badge tone="neutral">{activeTab.state.replace('-', ' ')}</Badge> : null}</div>
              <details className="demo-menu">
                <summary><FlaskConical size={14} /> Demo scenarios <ChevronDown size={12} /></summary>
                <div className="demo-menu__popover">
                  <span className="eyebrow">Failure injection</span>
                  <button type="button" onClick={(event) => { simulateScenario(activeTab.id, 'timeout'); event.currentTarget.closest('details')?.removeAttribute('open'); }}>Submission timeout</button>
                  <button type="button" onClick={(event) => { simulateScenario(activeTab.id, 'failure'); event.currentTarget.closest('details')?.removeAttribute('open'); }}>Worker failure</button>
                  <button type="button" disabled={!activeTab.result} onClick={(event) => { simulateScenario(activeTab.id, 'expired'); event.currentTarget.closest('details')?.removeAttribute('open'); }}>Expire result ticket</button>
                  <button type="button" disabled={!activeTab.result} onClick={(event) => { simulateScenario(activeTab.id, 'claimed'); event.currentTarget.closest('details')?.removeAttribute('open'); }}>Claim result elsewhere</button>
                  <small>These actions only change local demo state.</small>
                </div>
              </details>
            </div>

            <SqlEditor theme={settings.theme} value={activeTab.sql} onChange={(sql) => updateTab(activeTab.id, { sql })} onRun={() => runQuery(activeTab.id)} height={editorHeight - 153} />

            <div className="editor-footer">
              <div className="editor-footer__meta">
                <span><LockKeyhole size={12} /> Write SQL blocked</span>
                {settings.autoSaveDrafts && activeTab.draftSavedAt ? <span><Clock3 size={12} /> Draft saved {formatTime(activeTab.draftSavedAt)}</span> : null}
              </div>
              <div className="editor-footer__actions">
                <Button size="sm" icon={Save} onClick={() => setSaveOpen(true)}>Save</Button>
                {running ? <Button size="sm" variant="danger" icon={Square} onClick={() => cancelQuery(activeTab.id)}>Cancel</Button> : null}
                <Button size="sm" variant="primary" icon={Play} disabled={running} onClick={() => runQuery(activeTab.id)}>Run</Button>
              </div>
            </div>
          </section>

          <div
            className="workbench-splitter"
            role="separator"
            aria-label="Resize SQL editor"
            aria-orientation="horizontal"
            aria-valuemin={270}
            aria-valuemax={editorMax}
            aria-valuenow={editorHeight}
            title="Drag to resize · Double-click to reset"
            tabIndex={0}
            onDoubleClick={() => setEditorHeight(defaultEditorHeight)}
            onPointerDown={(event) => {
              event.currentTarget.setPointerCapture(event.pointerId);
              resizeRef.current = { startY: event.clientY, startHeight: editorHeight };
            }}
            onPointerMove={(event) => {
              if (!resizeRef.current) return;
              setEditorHeight(clampEditorHeight(resizeRef.current.startHeight + event.clientY - resizeRef.current.startY));
            }}
            onPointerUp={(event) => {
              resizeRef.current = undefined;
              if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
            }}
            onPointerCancel={() => { resizeRef.current = undefined; }}
            onKeyDown={(event) => {
              if (event.key === 'ArrowUp') { event.preventDefault(); setEditorHeight((value) => clampEditorHeight(value - 20)); }
              if (event.key === 'ArrowDown') { event.preventDefault(); setEditorHeight((value) => clampEditorHeight(value + 20)); }
              if (event.key === 'Home') { event.preventDefault(); setEditorHeight(270); }
              if (event.key === 'End') { event.preventDefault(); setEditorHeight(editorMax); }
            }}
          />

          <ResultsPanel tab={activeTab} onExport={() => setExportOpen(true)} onRun={() => runQuery(activeTab.id)} onRecover={() => recoverQuery(activeTab.id)} />
        </div>

        {narrowInspector && inspectorOpen ? <button type="button" className="inspector-backdrop" aria-label="Close inspector" onClick={() => setInspectorOpen(false)} /> : null}
        {inspectorOpen ? <QueryStatePanel tab={activeTab} onClose={() => setInspectorOpen(false)} /> : null}
      </div>

      <SaveQueryDialog open={saveOpen} onClose={() => setSaveOpen(false)} tab={activeTab} />
      <ExportDialog open={exportOpen} onClose={() => setExportOpen(false)} tab={activeTab} />
    </div>
  );
}
