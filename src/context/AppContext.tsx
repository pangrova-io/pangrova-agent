import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  buildMockProfile,
  buildMockResult,
  initialAgentAudit,
  initialAgentPolicy,
  initialConnections,
  initialDashboards,
  initialDataAgentPreferences,
  initialHistory,
  initialQueryTabs,
  initialSavedQueries,
  initialSettings,
  queryIdFor,
} from '../data/mockData';
import { usePersistentState } from '../hooks/usePersistentState';
import { isQueryActive, isWriteSql, makeId } from '../lib/utils';
import type {
  AgentAuditEntry,
  AgentPolicy,
  AppSettings,
  Connection,
  Dashboard,
  DataAgentConversation,
  DataAgentLaunchRequest,
  DataAgentPreferences,
  HistoryEntry,
  PageId,
  QueryState,
  QueryTab,
  SavedQuery,
  ToastMessage,
} from '../types';

interface OpenQueryOptions {
  title?: string;
  connectionId?: string;
  catalog?: string;
  schema?: string;
}

type DemoScenario = 'timeout' | 'failure' | 'expired' | 'claimed';

interface AppContextValue {
  page: PageId;
  setPage: (page: PageId) => void;
  settings: AppSettings;
  setSettings: React.Dispatch<React.SetStateAction<AppSettings>>;
  connections: Connection[];
  setConnections: React.Dispatch<React.SetStateAction<Connection[]>>;
  savedQueries: SavedQuery[];
  setSavedQueries: React.Dispatch<React.SetStateAction<SavedQuery[]>>;
  dashboards: Dashboard[];
  setDashboards: React.Dispatch<React.SetStateAction<Dashboard[]>>;
  dataAgentConversations: DataAgentConversation[];
  setDataAgentConversations: React.Dispatch<React.SetStateAction<DataAgentConversation[]>>;
  dataAgentPreferences: DataAgentPreferences;
  setDataAgentPreferences: React.Dispatch<React.SetStateAction<DataAgentPreferences>>;
  dataAgentLaunch?: DataAgentLaunchRequest;
  askDataAgent: (prompt?: string, context?: DataAgentLaunchRequest['context']) => void;
  clearDataAgentLaunch: () => void;
  agentPolicy: AgentPolicy;
  setAgentPolicy: React.Dispatch<React.SetStateAction<AgentPolicy>>;
  audit: AgentAuditEntry[];
  setAudit: React.Dispatch<React.SetStateAction<AgentAuditEntry[]>>;
  history: HistoryEntry[];
  queryTabs: QueryTab[];
  activeTabId: string;
  setActiveTabId: React.Dispatch<React.SetStateAction<string>>;
  activeTab?: QueryTab;
  toasts: ToastMessage[];
  notify: (toast: Omit<ToastMessage, 'id'>) => void;
  dismissToast: (id: string) => void;
  newQuery: (options?: OpenQueryOptions) => void;
  openQuery: (sql: string, options?: OpenQueryOptions) => void;
  openSavedQuery: (query: SavedQuery) => void;
  updateTab: (id: string, patch: Partial<QueryTab>) => void;
  requestCloseTab: (id: string) => void;
  pendingCloseTabId?: string;
  confirmCloseTab: () => void;
  cancelCloseTab: () => void;
  runQuery: (id: string) => void;
  cancelQuery: (id: string) => void;
  recoverQuery: (id: string) => void;
  simulateScenario: (id: string, scenario: DemoScenario) => void;
  addSavedQuery: (query: Omit<SavedQuery, 'id' | 'updatedAt'>) => SavedQuery;
  duplicateSavedQuery: (id: string) => void;
  addAudit: (entry: Omit<AgentAuditEntry, 'id' | 'timestamp'>) => void;
  resetDemo: () => void;
}

const AppContext = createContext<AppContextValue | undefined>(undefined);

function pageFromLocation(): PageId {
  const hash = window.location.hash.replace(/^#/, '');
  const pages: PageId[] = ['workbench', 'data-agent', 'saved', 'dashboards', 'agent', 'settings'];
  return pages.includes(hash as PageId) ? hash as PageId : 'workbench';
}

function deserializeDashboards(value: unknown): Dashboard[] {
  if (!Array.isArray(value)) return initialDashboards;
  const dashboards = value as Dashboard[];
  // Earlier imports could append several editable dashboards with the same ID.
  const reserved = new Set(dashboards.map((dashboard) => dashboard.id));
  const nextCopyNumber = new Map<string, number>();
  return dashboards.map((dashboard) => {
    let number = nextCopyNumber.get(dashboard.id);
    if (number === undefined) {
      nextCopyNumber.set(dashboard.id, 2);
      return dashboard;
    }
    let id: string;
    do {
      id = `${dashboard.id}-copy-${number++}`;
    } while (reserved.has(id));
    reserved.add(id);
    nextCopyNumber.set(dashboard.id, number);
    return { ...dashboard, id };
  });
}

function serializeTabs(tabs: QueryTab[]): unknown {
  return tabs.map((tab) => {
    const interrupted = isQueryActive(tab.state);
    return {
      id: tab.id,
      title: tab.title,
      sql: tab.sql,
      connectionId: tab.connectionId,
      catalog: tab.catalog,
      schema: tab.schema,
      state: interrupted ? 'outcome-unknown' : tab.state,
      queryId: tab.queryId,
      submittedAt: tab.submittedAt,
      finishedAt: tab.finishedAt,
      durationMs: tab.durationMs,
      error: tab.error,
      notice: interrupted
        ? 'The app restarted before a terminal state. Check the receipt; no query was resubmitted.'
        : tab.notice,
      resultOwner: 'idle',
      draftSavedAt: tab.draftSavedAt,
    };
  });
}

function deserializeTabs(value: unknown): QueryTab[] {
  if (!Array.isArray(value) || value.length === 0) return initialQueryTabs.map((tab) => ({ ...tab }));
  const allowedStates = new Set<QueryState>([
    'draft', 'submitting', 'accepted', 'queued', 'planning', 'scheduling', 'running', 'finishing',
    'streaming', 'finished', 'cancelling', 'cancelled', 'failed', 'outcome-unknown', 'result-expired', 'result-claimed',
  ]);
  const restored = value.filter((item): item is Partial<QueryTab> => Boolean(item) && typeof item === 'object').map((tab) => {
    const state = typeof tab.state === 'string' && allowedStates.has(tab.state as QueryState) ? tab.state as QueryState : 'draft';
    const needsResultNotice = state === 'finished' || state === 'result-expired' || state === 'result-claimed';
    return {
      ...tab,
      id: typeof tab.id === 'string' ? tab.id : makeId('tab'),
      title: typeof tab.title === 'string' ? tab.title : 'Untitled query',
      sql: typeof tab.sql === 'string' ? tab.sql : '',
      connectionId: typeof tab.connectionId === 'string' ? tab.connectionId : initialConnections[0].id,
      catalog: typeof tab.catalog === 'string' ? tab.catalog : 'iceberg',
      schema: typeof tab.schema === 'string' ? tab.schema : 'analytics',
      state,
      resultOwner: 'idle' as const,
      notice: needsResultNotice
        ? 'The result stream was not restored after restart. Run a new query to read it again.'
        : tab.notice,
    } as QueryTab;
  });
  return restored.length > 0 ? restored : initialQueryTabs.map((tab) => ({ ...tab }));
}

function serializeDataAgentConversations(conversations: DataAgentConversation[]): unknown {
  return conversations.map((conversation) => ({
    ...conversation,
    status: 'idle',
    messages: conversation.messages.map((message) => message.status === 'streaming'
      ? {
        ...message,
        status: 'cancelled',
        blocks: [...message.blocks, { type: 'text', content: 'Analysis was interrupted by a restart. No partial answer was published.' }],
        tools: message.tools.map((tool) => tool.status === 'running' ? { ...tool, status: 'error', detail: 'Interrupted by restart' } : tool),
      }
      : message),
  }));
}

export function AppProvider({ children }: { children: ReactNode }) {
  const [page, setPage] = useState<PageId>(pageFromLocation);
  const [settings, setSettings] = usePersistentState<AppSettings>('pangrova.settings.v1', initialSettings);
  const [connections, setConnections] = usePersistentState<Connection[]>('pangrova.connections.v1', initialConnections);
  const [savedQueries, setSavedQueries] = usePersistentState<SavedQuery[]>('pangrova.saved.v1', initialSavedQueries);
  const [dashboards, setDashboards] = usePersistentState<Dashboard[]>('pangrova.dashboards.v1', initialDashboards, {
    deserialize: deserializeDashboards,
  });
  const [dataAgentConversations, setDataAgentConversations] = usePersistentState<DataAgentConversation[]>('pangrova.data-agent-conversations.v1', [], {
    serialize: serializeDataAgentConversations,
  });
  const [dataAgentPreferences, setDataAgentPreferences] = usePersistentState<DataAgentPreferences>('pangrova.data-agent-preferences.v1', initialDataAgentPreferences);
  const [dataAgentLaunch, setDataAgentLaunch] = useState<DataAgentLaunchRequest>();
  const [agentPolicy, setAgentPolicy] = usePersistentState<AgentPolicy>('pangrova.agent-policy.v1', initialAgentPolicy);
  const [audit, setAudit] = usePersistentState<AgentAuditEntry[]>('pangrova.agent-audit.v1', initialAgentAudit);
  const [history, setHistory] = usePersistentState<HistoryEntry[]>('pangrova.history.v1', initialHistory);
  const [queryTabs, setQueryTabs] = usePersistentState<QueryTab[]>('pangrova.tabs.v1', initialQueryTabs, {
    serialize: serializeTabs,
    deserialize: deserializeTabs,
  });
  const [activeTabId, setActiveTabId] = useState(() => queryTabs[0]?.id ?? 'tab-events');
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [pendingCloseTabId, setPendingCloseTabId] = useState<string>();
  const timers = useRef(new Map<string, number[]>());
  const toastTimers = useRef<number[]>([]);

  const activeTab = queryTabs.find((tab) => tab.id === activeTabId) ?? queryTabs[0];

  const dismissToast = useCallback((id: string) => {
    setToasts((current) => current.filter((toast) => toast.id !== id));
  }, []);

  const notify = useCallback((toast: Omit<ToastMessage, 'id'>) => {
    const id = makeId('toast');
    setToasts((current) => [...current.slice(-3), { ...toast, id }]);
    const timer = window.setTimeout(() => dismissToast(id), 4500);
    toastTimers.current.push(timer);
  }, [dismissToast]);

  const clearTimers = useCallback((tabId: string) => {
    const scheduled = timers.current.get(tabId) ?? [];
    scheduled.forEach((timer) => window.clearTimeout(timer));
    timers.current.delete(tabId);
  }, []);

  const clearAllTimers = useCallback(() => {
    timers.current.forEach((scheduled) => scheduled.forEach((timer) => window.clearTimeout(timer)));
    timers.current.clear();
  }, []);

  const schedule = useCallback((tabId: string, delay: number, callback: () => void) => {
    const timer = window.setTimeout(() => {
      callback();
      const scheduled = timers.current.get(tabId) ?? [];
      timers.current.set(tabId, scheduled.filter((item) => item !== timer));
    }, delay);
    timers.current.set(tabId, [...(timers.current.get(tabId) ?? []), timer]);
  }, []);

  const patchTab = useCallback((id: string, patch: Partial<QueryTab>) => {
    setQueryTabs((tabs) => tabs.map((tab) => tab.id === id ? { ...tab, ...patch } : tab));
  }, [setQueryTabs]);

  const updateTab = useCallback((id: string, patch: Partial<QueryTab>) => {
    setQueryTabs((tabs) => tabs.map((tab) => {
      if (tab.id !== id) return tab;
      return {
        ...tab,
        ...patch,
        draftSavedAt: patch.sql !== undefined && settings.autoSaveDrafts
          ? new Date().toISOString()
          : tab.draftSavedAt,
      };
    }));
  }, [setQueryTabs, settings.autoSaveDrafts]);

  const addHistory = useCallback((entry: Omit<HistoryEntry, 'id'>) => {
    setHistory((current) => [{ ...entry, id: makeId('history') }, ...current].slice(0, 60));
  }, [setHistory]);

  const newQuery = useCallback((options: OpenQueryOptions = {}) => {
    const id = makeId('tab');
    const connection = connections.find((item) => item.id === options.connectionId)
      ?? connections.find((item) => item.status === 'connected')
      ?? connections[0];
    const tab: QueryTab = {
      id,
      title: options.title ?? 'Untitled query',
      sql: '',
      connectionId: connection?.id ?? '',
      catalog: options.catalog ?? connection?.defaultCatalog ?? 'iceberg',
      schema: options.schema ?? connection?.defaultSchema ?? 'analytics',
      state: 'draft',
      resultOwner: 'idle',
      draftSavedAt: new Date().toISOString(),
    };
    setQueryTabs((tabs) => [...tabs, tab]);
    setActiveTabId(id);
    setPage('workbench');
  }, [connections, setQueryTabs]);

  const openQuery = useCallback((sql: string, options: OpenQueryOptions = {}) => {
    const id = makeId('tab');
    const connection = connections.find((item) => item.id === options.connectionId)
      ?? connections.find((item) => item.status === 'connected')
      ?? connections[0];
    setQueryTabs((tabs) => [...tabs, {
      id,
      title: options.title ?? 'Query from library',
      sql,
      connectionId: connection?.id ?? '',
      catalog: options.catalog ?? connection?.defaultCatalog ?? 'iceberg',
      schema: options.schema ?? connection?.defaultSchema ?? 'analytics',
      state: 'draft',
      resultOwner: 'idle',
      draftSavedAt: new Date().toISOString(),
    }]);
    setActiveTabId(id);
    setPage('workbench');
  }, [connections, setQueryTabs]);

  const openSavedQuery = useCallback((query: SavedQuery) => {
    openQuery(query.sql, {
      title: query.name,
      connectionId: query.connectionId,
      catalog: query.catalog,
      schema: query.schema,
    });
  }, [openQuery]);

  const closeTab = useCallback((id: string) => {
    clearTimers(id);
    if (!queryTabs.some((tab) => tab.id === id)) return;
    if (queryTabs.length === 1) {
      const replacement: QueryTab = {
        id: makeId('tab'),
        title: 'Untitled query',
        sql: '',
        connectionId: connections[0]?.id ?? '',
        catalog: connections[0]?.defaultCatalog ?? 'iceberg',
        schema: connections[0]?.defaultSchema ?? 'analytics',
        state: 'draft',
        resultOwner: 'idle',
      };
      setQueryTabs([replacement]);
      setActiveTabId(replacement.id);
      return;
    }
    const index = queryTabs.findIndex((tab) => tab.id === id);
    const next = queryTabs.filter((tab) => tab.id !== id);
    setQueryTabs(next);
    if (id === activeTabId) setActiveTabId(next[Math.max(0, index - 1)].id);
  }, [activeTabId, clearTimers, connections, queryTabs, setQueryTabs]);

  const requestCloseTab = useCallback((id: string) => {
    const tab = queryTabs.find((item) => item.id === id);
    if (tab && isQueryActive(tab.state) && settings.confirmRunningClose) {
      setPendingCloseTabId(id);
      return;
    }
    closeTab(id);
  }, [closeTab, queryTabs, settings.confirmRunningClose]);

  const confirmCloseTab = useCallback(() => {
    if (pendingCloseTabId) closeTab(pendingCloseTabId);
    setPendingCloseTabId(undefined);
  }, [closeTab, pendingCloseTabId]);

  const cancelCloseTab = useCallback(() => setPendingCloseTabId(undefined), []);

  const runQuery = useCallback((id: string) => {
    const tab = queryTabs.find((item) => item.id === id);
    if (!tab) return;
    if (!tab.sql.trim()) {
      notify({ type: 'warning', title: 'SQL is empty', message: 'Write or select a query before running it.' });
      return;
    }
    if (isQueryActive(tab.state)) return;
    if (isWriteSql(tab.sql)) {
      patchTab(id, {
        state: 'failed',
        error: 'Write statements are disabled in this read-only demo. A client-side keyword check is not authorization; the desktop client will rely on a server-side read-only role.',
      });
      notify({ type: 'error', title: 'Read-only policy', message: 'This query looks like a write and was not submitted.' });
      return;
    }
    const connection = connections.find((item) => item.id === tab.connectionId);
    if (!connection || connection.status !== 'connected') {
      patchTab(id, { state: 'failed', error: 'The selected connection is not connected. Test the connection or choose another one.' });
      notify({ type: 'error', title: 'Connection unavailable', message: 'No query was submitted.' });
      return;
    }

    clearTimers(id);
    const startedAt = Date.now();
    const queryId = queryIdFor();
    let finalRowsRead = 0;
    patchTab(id, {
      state: 'submitting',
      queryId,
      submittedAt: new Date(startedAt).toISOString(),
      finishedAt: undefined,
      durationMs: undefined,
      error: undefined,
      notice: undefined,
      result: undefined,
      profile: undefined,
      resultOwner: 'idle',
    });

    const states: Array<[number, QueryState]> = [
      [260, 'accepted'],
      [580, 'queued'],
      [860, 'planning'],
      [1160, 'scheduling'],
      [1500, 'running'],
      [2050, 'finishing'],
    ];
    states.forEach(([delay, state]) => schedule(id, delay, () => patchTab(id, { state })));
    schedule(id, 2320, () => {
      const result = buildMockResult(tab.sql, queryId);
      const profile = buildMockProfile(result, 3180);
      finalRowsRead = result.rowsRead;
      patchTab(id, { state: 'streaming', result, profile, resultOwner: 'shared' });
    });
    schedule(id, 3180, () => {
      const durationMs = Date.now() - startedAt;
      patchTab(id, {
        state: 'finished',
        finishedAt: new Date().toISOString(),
        durationMs,
        resultOwner: 'shared',
      });
      addHistory({
        queryId,
        sql: tab.sql,
        connectionId: tab.connectionId,
        state: 'finished',
        startedAt: new Date(startedAt).toISOString(),
        durationMs,
        rowsRead: finalRowsRead,
      });
    });
  }, [addHistory, clearTimers, connections, notify, patchTab, queryTabs, schedule]);

  const cancelQuery = useCallback((id: string) => {
    const tab = queryTabs.find((item) => item.id === id);
    if (!tab || !isQueryActive(tab.state) || tab.state === 'cancelling') return;
    clearTimers(id);
    const startedAt = tab.submittedAt ? new Date(tab.submittedAt).getTime() : Date.now();
    patchTab(id, { state: 'cancelling', notice: 'Cancellation accepted. Waiting for the query to drain.' });
    schedule(id, 720, () => {
      const durationMs = Date.now() - startedAt;
      patchTab(id, {
        state: 'cancelled',
        finishedAt: new Date().toISOString(),
        durationMs,
        result: undefined,
        profile: undefined,
        resultOwner: 'idle',
        notice: 'Cancellation is drained. No result stream remains.',
      });
      addHistory({
        queryId: tab.queryId,
        sql: tab.sql,
        connectionId: tab.connectionId,
        state: 'cancelled',
        startedAt: tab.submittedAt ?? new Date().toISOString(),
        durationMs,
        rowsRead: 0,
      });
    });
  }, [addHistory, clearTimers, patchTab, queryTabs, schedule]);

  const recoverQuery = useCallback((id: string) => {
    const tab = queryTabs.find((item) => item.id === id);
    if (!tab || tab.state !== 'outcome-unknown') return;
    clearTimers(id);
    patchTab(id, { state: 'running', notice: 'Checking the existing receipt. The query is not being resubmitted.' });
    schedule(id, 900, () => {
      patchTab(id, {
        state: 'finished',
        finishedAt: new Date().toISOString(),
        result: undefined,
        profile: undefined,
        resultOwner: 'idle',
        notice: 'Receipt recovered. The query reached a terminal state, but consumed results were not restored. Start a new query to read again.',
      });
      addHistory({
        queryId: tab.queryId,
        sql: tab.sql,
        connectionId: tab.connectionId,
        state: 'finished',
        startedAt: tab.submittedAt ?? new Date().toISOString(),
        durationMs: tab.durationMs ?? 900,
        rowsRead: 0,
      });
      notify({ type: 'info', title: 'Receipt recovered', message: 'No automatic resubmit was performed.' });
    });
  }, [addHistory, clearTimers, notify, patchTab, queryTabs, schedule]);

  const simulateScenario = useCallback((id: string, scenario: DemoScenario) => {
    const tab = queryTabs.find((item) => item.id === id);
    if (!tab) return;
    clearTimers(id);
    if (scenario === 'expired' || scenario === 'claimed') {
      if (!tab.result) {
        notify({ type: 'warning', title: 'No result to change', message: 'Run the query to completion first.' });
        return;
      }
      patchTab(id, {
        state: scenario === 'expired' ? 'result-expired' : 'result-claimed',
        result: undefined,
        resultOwner: 'idle',
        notice: scenario === 'expired'
          ? 'The Flight ticket expired. Run a new query; the old cursor cannot be replayed.'
          : 'Another consumer claimed this result. The cursor is single-use and cannot be replayed.',
      });
      return;
    }

    const startedAt = Date.now();
    const queryId = queryIdFor();
    patchTab(id, {
      state: 'submitting',
      queryId,
      submittedAt: new Date(startedAt).toISOString(),
      result: undefined,
      profile: undefined,
      resultOwner: 'idle',
      error: undefined,
      notice: undefined,
    });
    if (scenario === 'timeout') {
      schedule(id, 850, () => {
        patchTab(id, {
          state: 'outcome-unknown',
          error: 'The submit response timed out. The server may have accepted the query.',
          notice: 'Do not rerun automatically. Check the receipt first.',
        });
        addHistory({
          queryId,
          sql: tab.sql,
          connectionId: tab.connectionId,
          state: 'outcome-unknown',
          startedAt: new Date(startedAt).toISOString(),
          durationMs: 850,
          rowsRead: 0,
        });
      });
      return;
    }

    schedule(id, 300, () => patchTab(id, { state: 'accepted' }));
    schedule(id, 700, () => patchTab(id, { state: 'running' }));
    schedule(id, 1450, () => {
      patchTab(id, {
        state: 'failed',
        finishedAt: new Date().toISOString(),
        durationMs: Date.now() - startedAt,
        error: 'Worker exited while reading partition 3. No partial result was published. (Demo failure scenario)',
      });
      addHistory({
        queryId,
        sql: tab.sql,
        connectionId: tab.connectionId,
        state: 'failed',
        startedAt: new Date(startedAt).toISOString(),
        durationMs: Date.now() - startedAt,
        rowsRead: 0,
      });
    });
  }, [addHistory, clearTimers, notify, patchTab, queryTabs, schedule]);

  const addSavedQuery = useCallback((query: Omit<SavedQuery, 'id' | 'updatedAt'>) => {
    const saved: SavedQuery = { ...query, id: makeId('saved'), updatedAt: new Date().toISOString() };
    setSavedQueries((current) => [saved, ...current]);
    return saved;
  }, [setSavedQueries]);

  const duplicateSavedQuery = useCallback((id: string) => {
    setSavedQueries((current) => {
      const source = current.find((query) => query.id === id);
      if (!source) return current;
      return [{ ...source, id: makeId('saved'), name: `${source.name} copy`, updatedAt: new Date().toISOString() }, ...current];
    });
  }, [setSavedQueries]);

  const addAudit = useCallback((entry: Omit<AgentAuditEntry, 'id' | 'timestamp'>) => {
    setAudit((current) => [{ ...entry, id: makeId('audit'), timestamp: new Date().toISOString() }, ...current].slice(0, 80));
  }, [setAudit]);

  const askDataAgent = useCallback((prompt = '', context?: DataAgentLaunchRequest['context']) => {
    setDataAgentLaunch({ id: makeId('agent-launch'), prompt, context });
    setPage('data-agent');
  }, []);

  const clearDataAgentLaunch = useCallback(() => setDataAgentLaunch(undefined), []);

  const resetDemo = useCallback(() => {
    clearAllTimers();
    Object.keys(localStorage).filter((key) => key.startsWith('pangrova.')).forEach((key) => localStorage.removeItem(key));
    setSettings(initialSettings);
    setConnections(initialConnections);
    setSavedQueries(initialSavedQueries);
    setDashboards(initialDashboards);
    setDataAgentConversations([]);
    setDataAgentPreferences(initialDataAgentPreferences);
    setDataAgentLaunch(undefined);
    setAgentPolicy(initialAgentPolicy);
    setAudit(initialAgentAudit);
    setHistory(initialHistory);
    setQueryTabs(initialQueryTabs.map((tab) => ({ ...tab })));
    setActiveTabId(initialQueryTabs[0].id);
    setPage('workbench');
    setPendingCloseTabId(undefined);
    notify({ type: 'success', title: 'Demo data reset', message: 'Connections, queries, dashboards, and settings were restored.' });
  }, [clearAllTimers, setAgentPolicy, setAudit, setConnections, setDashboards, setDataAgentConversations, setDataAgentPreferences, setHistory, setQueryTabs, setSavedQueries, setSettings]);

  useEffect(() => clearAllTimers, [clearAllTimers]);
  useEffect(() => () => toastTimers.current.forEach((timer) => window.clearTimeout(timer)), []);
  useEffect(() => {
    const onHashChange = () => setPage(pageFromLocation());
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);
  useEffect(() => {
    if (window.location.hash !== `#${page}`) window.history.replaceState(null, '', `#${page}`);
  }, [page]);

  const value = useMemo<AppContextValue>(() => ({
    page,
    setPage,
    settings,
    setSettings,
    connections,
    setConnections,
    savedQueries,
    setSavedQueries,
    dashboards,
    setDashboards,
    dataAgentConversations,
    setDataAgentConversations,
    dataAgentPreferences,
    setDataAgentPreferences,
    dataAgentLaunch,
    askDataAgent,
    clearDataAgentLaunch,
    agentPolicy,
    setAgentPolicy,
    audit,
    setAudit,
    history,
    queryTabs,
    activeTabId,
    setActiveTabId,
    activeTab,
    toasts,
    notify,
    dismissToast,
    newQuery,
    openQuery,
    openSavedQuery,
    updateTab,
    requestCloseTab,
    pendingCloseTabId,
    confirmCloseTab,
    cancelCloseTab,
    runQuery,
    cancelQuery,
    recoverQuery,
    simulateScenario,
    addSavedQuery,
    duplicateSavedQuery,
    addAudit,
    resetDemo,
  }), [
    page,
    settings,
    connections,
    savedQueries,
    dashboards,
    dataAgentConversations,
    dataAgentPreferences,
    dataAgentLaunch,
    askDataAgent,
    clearDataAgentLaunch,
    agentPolicy,
    audit,
    history,
    queryTabs,
    activeTabId,
    setActiveTabId,
    activeTab,
    toasts,
    notify,
    dismissToast,
    newQuery,
    openQuery,
    openSavedQuery,
    updateTab,
    requestCloseTab,
    pendingCloseTabId,
    confirmCloseTab,
    cancelCloseTab,
    runQuery,
    cancelQuery,
    recoverQuery,
    simulateScenario,
    addSavedQuery,
    duplicateSavedQuery,
    addAudit,
    resetDemo,
  ]);

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp(): AppContextValue {
  const context = useContext(AppContext);
  if (!context) throw new Error('useApp must be used inside AppProvider');
  return context;
}
