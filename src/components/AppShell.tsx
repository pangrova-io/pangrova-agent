import {
  Bell,
  Bookmark,
  Bot,
  CheckCircle2,
  ChevronDown,
  CircleHelp,
  FlaskConical,
  LayoutDashboard,
  LoaderCircle,
  PanelLeftClose,
  PanelLeftOpen,
  PanelsTopLeft,
  Search,
  Server,
  Settings,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import { lazy, Suspense, useCallback, useEffect, useState, type ComponentType } from 'react';
import { useApp } from '../context/AppContext';
import { useMediaQuery } from '../hooks/usePersistentState';
import { cx, queryStateLabel } from '../lib/utils';
import type { PageId } from '../types';
import { ConnectionDialog } from './ConnectionDialog';
import { CommandPalette } from './CommandPalette';
import { Badge } from './ui/Badge';
import { Button, IconButton } from './ui/Button';
import { Modal } from './ui/Modal';
import { ToastViewport } from './ui/ToastViewport';

const navigation: Array<{ id: PageId; label: string; icon: ComponentType<{ size?: number; 'aria-hidden'?: boolean | 'true' | 'false' }>; shortcut?: string }> = [
  { id: 'workbench', label: 'Workbench', icon: PanelsTopLeft },
  { id: 'data-agent', label: 'Data Agent', icon: Sparkles },
  { id: 'saved', label: 'History', icon: Bookmark },
  { id: 'dashboards', label: 'Dashboards', icon: LayoutDashboard },
  { id: 'agent', label: 'MCP Agent', icon: Bot },
  { id: 'settings', label: 'Settings', icon: Settings },
];

const pageLabels: Record<PageId, string> = {
  workbench: 'Workbench',
  'data-agent': 'Data Agent',
  saved: 'History',
  dashboards: 'Dashboards',
  agent: 'MCP Agent',
  settings: 'Settings',
};

const WorkbenchPage = lazy(() => import('../pages/WorkbenchPage').then((module) => ({ default: module.WorkbenchPage })));
const DataAgentPage = lazy(() => import('../pages/DataAgentPage').then((module) => ({ default: module.DataAgentPage })));
const SavedPage = lazy(() => import('../pages/SavedPage').then((module) => ({ default: module.SavedPage })));
const DashboardsPage = lazy(() => import('../pages/DashboardsPage').then((module) => ({ default: module.DashboardsPage })));
const AgentPage = lazy(() => import('../pages/AgentPage').then((module) => ({ default: module.AgentPage })));
const SettingsPage = lazy(() => import('../pages/SettingsPage').then((module) => ({ default: module.SettingsPage })));

function PageLoading() {
  return (
    <div className="page-loading" role="status">
      <LoaderCircle className="spin" size={20} aria-hidden="true" />
      <span>Loading workspace…</span>
    </div>
  );
}

function Logo() {
  return (
    <div className="brand">
      <span className="brand__mark brand__mark--official" aria-hidden="true">
        <img src="/pangrova-logo.png" alt="" />
      </span>
      <span className="brand__text">
        <strong>Pangrova</strong>
        <small>Studio</small>
      </span>
    </div>
  );
}

export function AppShell() {
  const {
    page,
    setPage,
    settings,
    connections,
    activeTab,
    queryTabs,
    pendingCloseTabId,
    confirmCloseTab,
    cancelCloseTab,
    notify,
    newQuery,
    agentPolicy,
  } = useApp();
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [connectionDialogOpen, setConnectionDialogOpen] = useState(false);
  const [connectionDialogId, setConnectionDialogId] = useState<string>();
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const narrow = useMediaQuery('(max-width: 980px)');
  const compact = sidebarCollapsed || narrow;
  const systemDark = useMediaQuery('(prefers-color-scheme: dark)');
  const resolvedTheme = settings.theme === 'system' ? (systemDark ? 'dark' : 'light') : settings.theme;
  const activeConnection = connections.find((connection) => connection.id === activeTab?.connectionId) ?? connections[0];
  const pendingTab = queryTabs.find((tab) => tab.id === pendingCloseTabId);

  useEffect(() => {
    document.documentElement.dataset.theme = resolvedTheme;
    document.documentElement.dataset.density = settings.density;
    document.documentElement.dataset.motion = settings.reduceMotion ? 'reduced' : 'full';
  }, [resolvedTheme, settings.density, settings.reduceMotion]);

  const openConnections = useCallback((id?: string) => {
    setConnectionDialogId(id);
    setConnectionDialogOpen(true);
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey)) return;
      if (event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setCommandPaletteOpen((value) => !value);
      }
      if (event.key.toLowerCase() === 'n') {
        event.preventDefault();
        newQuery();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [newQuery]);

  return (
    <div className={cx('app-shell', compact && 'sidebar-is-compact')}>
      <header className="titlebar">
        <div className="traffic-lights" aria-hidden="true">
          <span className="traffic-light traffic-light--close" />
          <span className="traffic-light traffic-light--minimize" />
          <span className="traffic-light traffic-light--maximize" />
        </div>
        <div className="titlebar__title">
          <span>Pangrova Studio</span>
          <span className="titlebar__document">{pageLabels[page]}</span>
        </div>
        <div className="titlebar__actions">
          <Badge tone="accent"><FlaskConical size={11} /> Product preview</Badge>
          <IconButton icon={compact ? PanelLeftOpen : PanelLeftClose} label={compact ? 'Expand sidebar' : 'Collapse sidebar'} size="sm" onClick={() => setSidebarCollapsed((value) => !value)} />
        </div>
      </header>

      <aside className="sidebar" aria-label="Main navigation">
        <div className="sidebar__top">
          <Logo />
          <div className="workspace-switcher">
            <span className="workspace-switcher__icon"><ShieldCheck size={16} aria-hidden="true" /></span>
            <span className="workspace-switcher__text"><strong>Local workspace</strong><small>No cloud account</small></span>
            <ChevronDown size={14} aria-hidden="true" />
          </div>
        </div>

        <nav className="nav-list">
          <span className="nav-list__label">Workspace</span>
          {navigation.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                className={cx('nav-item', page === item.id && 'is-active')}
                onClick={() => setPage(item.id)}
                aria-current={page === item.id ? 'page' : undefined}
                title={compact ? item.label : undefined}
              >
                <Icon size={18} aria-hidden="true" />
                <span className="nav-item__label">{item.label}</span>
                {item.id === 'data-agent' ? <span className="nav-item__ai">AI</span> : null}
                {item.id === 'agent' ? <span className={cx('nav-item__dot', agentPolicy.enabled && 'is-enabled')} aria-label={agentPolicy.enabled ? 'MCP Agent is enabled' : 'MCP Agent is disabled'} /> : null}
              </button>
            );
          })}
        </nav>

        <div className="sidebar__connections">
          <div className="sidebar__section-title">
            <span>Connections</span>
            <IconButton icon={Server} label="Manage connections" size="sm" onClick={() => openConnections()} />
          </div>
          {connections.slice(0, 4).map((connection) => (
            <button key={connection.id} type="button" className="quick-connection" onClick={() => openConnections(connection.id)} title={connection.name}>
              <span className={cx('status-dot', `status-dot--${connection.status}`)} aria-hidden="true" />
              <span className="quick-connection__name">{connection.name}</span>
              <small>{connection.environment === 'Production' ? 'Prod' : connection.environment === 'Staging' ? 'Stage' : 'Dev'}</small>
            </button>
          ))}
        </div>

        <div className="sidebar__footer">
          <div className="local-card">
            <span className="local-card__icon"><CheckCircle2 size={16} aria-hidden="true" /></span>
            <span><strong>Local-first</strong><small>Demo data stays in this browser</small></span>
          </div>
          <button type="button" className="profile-row" onClick={() => setPage('settings')}>
            <span className="avatar">SX</span>
            <span className="profile-row__text"><strong>Sun Xiaojian</strong><small>Personal workspace</small></span>
            <Settings size={14} aria-hidden="true" />
          </button>
        </div>
      </aside>

      <div className="app-main">
        <header className="topbar">
          <div className="breadcrumbs">
            <span>Pangrova</span>
            <span className="breadcrumbs__separator">/</span>
            <strong>{pageLabels[page]}</strong>
          </div>
          <div className="topbar__actions">
            <button type="button" className="command-trigger" aria-label="Open command palette" onClick={() => setCommandPaletteOpen(true)}><Search size={14} /><span>Search or jump to…</span><kbd>⌘K</kbd></button>
            <button type="button" className="connection-pill" onClick={() => openConnections(activeConnection?.id)}>
              <span className={cx('status-dot', `status-dot--${activeConnection?.status ?? 'disconnected'}`)} aria-hidden="true" />
              <span>{activeConnection?.name ?? 'No connection'}</span>
              <ChevronDown size={13} aria-hidden="true" />
            </button>
            <IconButton icon={CircleHelp} label="Demo information" size="sm" onClick={() => notify({
              type: 'info',
              title: 'Interface demo',
              message: 'Queries, profiles, exports, and connection tests use local mock data. No Pangrova cluster is contacted.',
            })} />
            <IconButton icon={Bell} label="Notifications" size="sm" onClick={() => notify({ type: 'info', title: 'No new notifications', message: 'Query and policy events appear here.' })} />
          </div>
        </header>

        <main className="page-host" id="main-content">
          <Suspense fallback={<PageLoading />}>
            {page === 'workbench' ? <WorkbenchPage /> : null}
            {page === 'data-agent' ? <DataAgentPage /> : null}
            {page === 'saved' ? <SavedPage /> : null}
            {page === 'dashboards' ? <DashboardsPage /> : null}
            {page === 'agent' ? <AgentPage /> : null}
            {page === 'settings' ? <SettingsPage /> : null}
          </Suspense>
        </main>

        <footer className="statusbar">
          <div className="statusbar__group">
            <span className={cx('status-dot', `status-dot--${activeConnection?.status ?? 'disconnected'}`)} aria-hidden="true" />
            <span>{activeConnection?.status === 'connected' ? 'Connected' : 'Offline'}</span>
            <span className="statusbar__divider" />
            <span>{activeConnection?.environment ?? 'No environment'}</span>
          </div>
          <div className="statusbar__group statusbar__group--center">
            <span>ResultOwner</span>
            <strong>{activeTab?.resultOwner === 'shared' ? 'Shared · UI + export' : 'Idle'}</strong>
            {activeTab && activeTab.state !== 'draft' ? <><span className="statusbar__divider" /><span>{queryStateLabel(activeTab.state)}</span></> : null}
          </div>
          <div className="statusbar__group">
            <FlaskConical size={12} aria-hidden="true" />
            <span>Mock runtime</span>
            <span className="statusbar__divider" />
            <span>v0.1.0</span>
          </div>
        </footer>
      </div>

      <ConnectionDialog open={connectionDialogOpen} onClose={() => setConnectionDialogOpen(false)} initialConnectionId={connectionDialogId} />
      <Modal
        open={Boolean(pendingCloseTabId)}
        onClose={cancelCloseTab}
        title="Close a running query?"
        description="The demo will cancel the local query simulation. On a real client, closing a tab does not cancel the server query."
        size="sm"
        footer={(
          <>
            <Button onClick={cancelCloseTab}>Keep tab</Button>
            <Button variant="danger" icon={X} onClick={confirmCloseTab}>Close tab</Button>
          </>
        )}
      >
        <p className="confirm-copy"><strong>{pendingTab?.title ?? 'This query'}</strong> is still {pendingTab ? queryStateLabel(pendingTab.state).toLowerCase() : 'active'}.</p>
      </Modal>
      <CommandPalette open={commandPaletteOpen} onClose={() => setCommandPaletteOpen(false)} onManageConnections={openConnections} />
      <ToastViewport />
    </div>
  );
}
