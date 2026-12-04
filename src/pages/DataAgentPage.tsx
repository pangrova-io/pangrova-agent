import {
  ArrowDown,
  ArrowUpRight,
  BarChart3,
  Check,
  Copy,
  Database,
  FileSearch,
  LayoutDashboard,
  LoaderCircle,
  MessageSquare,
  PanelLeft,
  PanelRight,
  Pencil,
  Play,
  Plus,
  Search,
  Sparkles,
  Table2,
  Trash2,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useApp } from '../context/AppContext';
import { demoCatalogs } from '../data/mockData';
import { useMediaQuery } from '../hooks/usePersistentState';
import { useDataAgentRuntime } from '../hooks/useDataAgentRuntime';
import { cx, formatTime, makeId } from '../lib/utils';
import type {
  DataAgentBlock,
  DataAgentContext,
  DataAgentConversation,
  DataAgentMessage,
  DashboardWidget,
  WidgetData,
} from '../types';
import { AgentBlockView } from '../components/data-agent/AgentBlockView';
import { AgentComposer } from '../components/data-agent/AgentComposer';
import { AgentContextPanel } from '../components/data-agent/AgentContextPanel';
import { Badge } from '../components/ui/Badge';
import { Button, IconButton } from '../components/ui/Button';
import { Field } from '../components/ui/Field';
import { Modal } from '../components/ui/Modal';

const suggestions = [
  { icon: BarChart3, kicker: 'Performance', prompt: 'Why did revenue change this week?', detail: 'Trend, drivers, and next checks' },
  { icon: FileSearch, kicker: 'Anomalies', prompt: 'Find anomalies in event traffic', detail: 'Separate signal from noise' },
  { icon: Table2, kicker: 'Segments', prompt: 'Compare customer segments by lifetime value', detail: 'Evidence-backed cohort analysis' },
  { icon: Database, kicker: 'Metadata', prompt: 'Show the visible schema and important tables', detail: 'Permission-aware discovery' },
];

function buildDefaultContext(): DataAgentContext {
  const connectionId = 'conn-local';
  return {
    connectionId,
    catalog: 'iceberg',
    schema: 'analytics',
    tableNames: ['events', 'customers', 'orders', 'daily_metrics'],
  };
}

function messageText(message: DataAgentMessage): string {
  return message.blocks.filter((block): block is Extract<DataAgentBlock, { type: 'text' }> => block.type === 'text').map((block) => block.content).join('\n');
}

function conversationPreview(conversation: DataAgentConversation): string {
  const last = conversation.messages[conversation.messages.length - 1];
  return last ? messageText(last) : '';
}

function ToolTrace({ message }: { message: DataAgentMessage }) {
  const streaming = message.status === 'streaming';
  if (message.tools.length === 0 && !streaming) return null;
  const total = message.tools.length;
  const completed = message.tools.filter((tool) => tool.status === 'complete').length;
  const StatusIcon = completed === total ? Check : X;
  return (
    <details className="agent-tools" open={streaming}>
      <summary>
        {streaming ? <LoaderCircle className="spin" size={13} /> : <StatusIcon size={13} />}
        <span>{streaming ? 'Working through evidence' : `${completed} of ${total} ${total === 1 ? 'tool' : 'tools'} completed`}</span>
        <small>{streaming ? 'Live trace' : 'Inspect trace'}</small>
      </summary>
      <div className="agent-tools__list">
        {message.tools.map((tool) => (
          <div key={tool.id} className={cx('agent-tool', `is-${tool.status}`)}>
            <span>{tool.status === 'running' ? <LoaderCircle className="spin" size={12} /> : tool.status === 'error' ? <X size={12} /> : <Check size={12} />}</span>
            <div><strong>{tool.name}</strong><small>{tool.detail}</small></div>
            {tool.durationMs ? <time>{tool.durationMs} ms</time> : null}
          </div>
        ))}
        {streaming && message.tools.length === 0 ? <div className="agent-thinking"><span /><span /><span /><small>Understanding your question</small></div> : null}
      </div>
    </details>
  );
}

export function DataAgentPage() {
  const {
    dataAgentConversations,
    setDataAgentConversations,
    dataAgentPreferences,
    setDataAgentPreferences,
    dataAgentLaunch,
    clearDataAgentLaunch,
    activeTab,
    dashboards,
    setDashboards,
    openQuery,
    notify,
    settings,
  } = useApp();
  const [activeId, setActiveId] = useState<string | undefined>(() => dataAgentConversations[0]?.id);
  const [input, setInput] = useState('');
  const [draftContext, setDraftContext] = useState<DataAgentContext>(() => {
    const tabContext = activeTab
      ? {
        connectionId: activeTab.connectionId,
        catalog: activeTab.catalog,
        schema: activeTab.schema,
        tableNames: demoCatalogs.find((catalog) => catalog.name === activeTab.catalog)?.schemas.find((schema) => schema.name === activeTab.schema)?.tables.map((table) => table.name) ?? [],
        sql: activeTab.sql || undefined,
        queryId: activeTab.queryId,
        resultSummary: activeTab.result ? { rowsRead: activeTab.result.rowsRead, rowsRetained: activeTab.result.rowsRetained, truncated: activeTab.result.truncated } : undefined,
      }
      : undefined;
    return tabContext ?? buildDefaultContext();
  });
  const [contextOpen, setContextOpen] = useState(() => window.innerWidth > 1250);
  const [conversationsOpen, setConversationsOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [renameId, setRenameId] = useState<string>();
  const [renameValue, setRenameValue] = useState('');
  const [deleteId, setDeleteId] = useState<string>();
  const handledLaunch = useRef<string | undefined>(undefined);
  const streamRef = useRef<HTMLDivElement>(null);
  const autoScrollRef = useRef(true);
  const [showJumpToLatest, setShowJumpToLatest] = useState(false);
  const narrowContext = useMediaQuery('(max-width: 1250px)');
  const runtime = useDataAgentRuntime({
    conversations: dataAgentConversations,
    setConversations: setDataAgentConversations,
    preferences: dataAgentPreferences,
  });

  const activeConversation = dataAgentConversations.find((conversation) => conversation.id === activeId);
  const activeContext = activeConversation?.context ?? draftContext;
  const running = Boolean(runtime.runningConversationId);
  const deleteTarget = dataAgentConversations.find((conversation) => conversation.id === deleteId);
  const filteredConversations = useMemo(() => [...dataAgentConversations]
    .filter((conversation) => `${conversation.title} ${conversationPreview(conversation)}`.toLowerCase().includes(search.toLowerCase()))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)), [dataAgentConversations, search]);

  const createConversation = useCallback((context: DataAgentContext) => {
    const now = new Date().toISOString();
    const conversation: DataAgentConversation = {
      id: makeId('data-agent-conversation'),
      title: 'New analysis',
      createdAt: now,
      updatedAt: now,
      context,
      messages: [],
      status: 'idle',
    };
    setDataAgentConversations((current) => [conversation, ...current]);
    setActiveId(conversation.id);
    setInput('');
    return conversation;
  }, [setDataAgentConversations]);

  useEffect(() => {
    if (!activeId && dataAgentConversations[0]) setActiveId(dataAgentConversations[0].id);
  }, [activeId, dataAgentConversations]);

  useEffect(() => {
    if (!dataAgentLaunch || handledLaunch.current === dataAgentLaunch.id) return;
    handledLaunch.current = dataAgentLaunch.id;
    const conversation = createConversation(dataAgentLaunch.context ?? draftContext);
    setConversationsOpen(false);
    if (dataAgentLaunch.prompt.trim()) void runtime.run(conversation.id, dataAgentLaunch.prompt, conversation);
    clearDataAgentLaunch();
  }, [clearDataAgentLaunch, createConversation, dataAgentLaunch, draftContext, runtime.run]);

  useEffect(() => {
    autoScrollRef.current = true;
    setShowJumpToLatest(false);
  }, [activeConversation?.id]);

  useEffect(() => {
    const element = streamRef.current;
    if (!element) return;
    if (autoScrollRef.current) {
      element.scrollTop = element.scrollHeight;
      setShowJumpToLatest(false);
    } else {
      setShowJumpToLatest(true);
    }
  }, [activeConversation?.messages]);

  const handleStreamScroll = () => {
    const element = streamRef.current;
    if (!element) return;
    const distanceFromBottom = element.scrollHeight - element.scrollTop - element.clientHeight;
    const nearBottom = distanceFromBottom < 72;
    autoScrollRef.current = nearBottom;
    setShowJumpToLatest(!nearBottom);
  };

  const jumpToLatest = () => {
    const element = streamRef.current;
    if (!element) return;
    autoScrollRef.current = true;
    setShowJumpToLatest(false);
    element.scrollTo({ top: element.scrollHeight, behavior: settings.reduceMotion ? 'auto' : 'smooth' });
  };

  const updateContext = (patch: Partial<DataAgentContext>) => {
    if (activeConversation) {
      setDataAgentConversations((current) => current.map((conversation) => conversation.id === activeConversation.id
        ? { ...conversation, context: { ...conversation.context, ...patch }, updatedAt: new Date().toISOString() }
        : conversation));
    } else {
      setDraftContext((current) => ({ ...current, ...patch }));
    }
  };

  const updatePreferences = (patch: Partial<typeof dataAgentPreferences>) => {
    setDataAgentPreferences((current) => ({ ...current, ...patch }));
  };

  const newAnalysis = () => {
    if (running) {
      notify({ type: 'warning', title: 'Analysis is still running', message: 'Stop the current run before starting another one.' });
      return;
    }
    if (activeConversation && activeConversation.messages.length === 0) {
      setInput('');
      setConversationsOpen(false);
      return;
    }
    createConversation(activeContext);
    setConversationsOpen(false);
  };

  const sendPrompt = (prompt = input) => {
    const clean = prompt.trim();
    if (!clean || running) return;
    const conversation = activeConversation ?? createConversation(activeContext);
    setInput('');
    void runtime.run(conversation.id, clean, activeConversation ? undefined : conversation);
  };

  const runSql = (sql: string) => {
    openQuery(sql, {
      title: 'Data Agent query',
      connectionId: activeContext.connectionId,
      catalog: activeContext.catalog,
      schema: activeContext.schema,
    });
    notify({ type: 'success', title: 'Opened in Workbench', message: 'Review the generated SQL, then run it explicitly.' });
  };

  const copyAnswer = async (message: DataAgentMessage) => {
    try {
      await navigator.clipboard.writeText(messageText(message));
      notify({ type: 'success', title: 'Answer copied' });
    } catch {
      notify({ type: 'info', title: 'Clipboard unavailable', message: 'Select the answer text to copy it manually.' });
    }
  };

  const addToDashboard = (message: DataAgentMessage) => {
    const chart = message.blocks.find((block): block is Extract<DataAgentBlock, { type: 'chart' }> => block.type === 'chart');
    const metrics = message.blocks.find((block): block is Extract<DataAgentBlock, { type: 'metrics' }> => block.type === 'metrics');
    const sql = message.blocks.find((block): block is Extract<DataAgentBlock, { type: 'sql' }> => block.type === 'sql')?.content ?? 'SELECT * FROM iceberg.analytics.daily_metrics LIMIT 100;';
    let data: WidgetData;
    let type: DashboardWidget['type'];
    let size: DashboardWidget['size'];
    let title: string;
    if (chart) {
      type = chart.kind === 'line' ? 'line' : 'bars';
      size = 'large';
      title = chart.title;
      data = chart.kind === 'line'
        ? { kind: 'series', labels: chart.labels, values: chart.values, unit: chart.unit }
        : { kind: 'bars', labels: chart.labels, values: chart.values, unit: chart.unit };
    } else if (metrics) {
      const metric = metrics.items[0];
      type = 'metric';
      size = 'small';
      title = metric.label;
      data = { kind: 'metric', value: metric.value, delta: metric.delta, trend: metric.trend, caption: metric.caption ?? 'Data Agent analysis' };
    } else {
      notify({ type: 'warning', title: 'No visual result', message: 'Ask for a trend or metric before adding a widget.' });
      return;
    }
    const widget: DashboardWidget = { id: makeId('widget'), title, type, size, query: sql, status: 'ready', data, updatedAt: new Date().toISOString() };
    setDashboards((current) => {
      if (current.length === 0) {
        return [{
          id: makeId('dashboard'),
          name: 'AI Analysis',
          description: 'Visual evidence created by Data Agent.',
          connectionId: activeContext.connectionId,
          widgets: [widget],
          updatedAt: new Date().toISOString(),
        }];
      }
      return current.map((dashboard, index) => index === 0 ? { ...dashboard, widgets: [...dashboard.widgets, widget], updatedAt: new Date().toISOString() } : dashboard);
    });
    notify({ type: 'success', title: 'Added to dashboard', message: `${title} was added to ${dashboards[0]?.name ?? 'AI Analysis'}.` });
  };

  const confirmRename = () => {
    if (!renameId || !renameValue.trim()) return;
    setDataAgentConversations((current) => current.map((conversation) => conversation.id === renameId ? { ...conversation, title: renameValue.trim(), updatedAt: new Date().toISOString() } : conversation));
    setRenameId(undefined);
  };

  const confirmDelete = () => {
    if (!deleteId) return;
    if (runtime.runningConversationId === deleteId) runtime.stop();
    setDataAgentConversations((current) => current.filter((conversation) => conversation.id !== deleteId));
    if (activeId === deleteId) setActiveId(undefined);
    setDeleteId(undefined);
  };

  const lastAssistant = [...(activeConversation?.messages ?? [])].reverse().find((message) => message.role === 'assistant' && message.status === 'complete');

  return (
    <div className={cx('data-agent-page', contextOpen && 'context-is-open', conversationsOpen && 'conversations-is-open')}>
      <aside className="agent-conversations" aria-label="Data Agent conversations">
        <header className="agent-conversations__header"><div><span className="agent-conversations__logo"><Sparkles size={17} /></span><div><strong>Data Agent</strong><small>AI-first analysis</small></div></div><IconButton icon={X} label="Close conversations" size="sm" className="agent-conversations__mobile-close" onClick={() => setConversationsOpen(false)} /></header>
        <Button variant="primary" icon={Plus} onClick={newAnalysis}>New analysis</Button>
        <label className="agent-conversation-search"><Search size={13} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search analyses" aria-label="Search analyses" /></label>
        <div className="agent-conversations__label"><span>Recent</span><small>{filteredConversations.length}</small></div>
        <div className="agent-conversations__list">
          {filteredConversations.map((conversation) => {
            const preview = conversationPreview(conversation);
            return (
              <button key={conversation.id} type="button" className={cx('agent-conversation-item', activeId === conversation.id && 'is-active')} onClick={() => { setActiveId(conversation.id); setConversationsOpen(false); }}>
                <span className="agent-conversation-item__icon"><MessageSquare size={14} /></span>
                <span className="agent-conversation-item__content"><strong>{conversation.title}</strong><small>{preview || 'No messages yet'}</small><time>{formatTime(conversation.updatedAt)}</time></span>
                {conversation.status === 'running' ? <LoaderCircle className="spin" size={13} /> : null}
              </button>
            );
          })}
          {filteredConversations.length === 0 ? <div className="agent-conversations__empty"><MessageSquare size={18} /><span>No analyses yet</span><small>Start with a question below.</small></div> : null}
        </div>
        <div className="agent-conversations__footer"><ShieldNote /></div>
      </aside>

      <section className="agent-main-workspace">
        <header className="agent-workspace-header">
          <div className="agent-workspace-header__identity">
            <IconButton icon={PanelLeft} label="Open conversations" size="sm" className="agent-workspace__mobile-menu" onClick={() => setConversationsOpen(true)} />
            <div><h1>{activeConversation?.title ?? 'Data Agent'}</h1><span><span className="status-dot status-dot--connected" />Local analysis runtime</span></div>
          </div>
          <div className="agent-workspace-header__actions">
            <Badge tone="accent"><Sparkles size={11} />AI-first</Badge>
            {activeConversation ? <><IconButton icon={Pencil} label="Rename analysis" size="sm" onClick={() => { setRenameId(activeConversation.id); setRenameValue(activeConversation.title); }} /><IconButton icon={Trash2} label="Delete analysis" size="sm" onClick={() => setDeleteId(activeConversation.id)} /></> : null}
            <Button size="sm" icon={PanelRight} onClick={() => setContextOpen((value) => !value)}>{contextOpen ? 'Hide context' : 'Context'}</Button>
          </div>
        </header>

        {running && runtime.runningConversationId !== activeId ? <div className="agent-run-banner"><LoaderCircle className="spin" size={13} />An analysis is running in another conversation.<button type="button" onClick={runtime.stop}>Stop it</button></div> : null}

        <div ref={streamRef} className="agent-message-stream" onScroll={handleStreamScroll}>
          {!activeConversation || activeConversation.messages.length === 0 ? (
            <div className="agent-home">
              <div className="agent-home__hero">
                <span className="agent-home__mark"><Sparkles size={25} /></span>
                <Badge tone="accent">Schema-aware · read-only · evidence-backed</Badge>
                <h2>What do you want to understand?</h2>
                <p>Ask in natural language. Data Agent inspects the visible schema, proposes SQL, previews the result, and returns evidence you can verify.</p>
              </div>
              <AgentComposer value={input} onChange={setInput} onSend={() => sendPrompt()} onStop={runtime.stop} running={running} context={activeContext} onOpenContext={() => setContextOpen(true)} large />
              <div className="agent-suggestions">
                {suggestions.map((suggestion) => {
                  const Icon = suggestion.icon;
                  return <button key={suggestion.prompt} type="button" onClick={() => sendPrompt(suggestion.prompt)}><span><Icon size={17} /></span><div><small>{suggestion.kicker}</small><strong>{suggestion.prompt}</strong><p>{suggestion.detail}</p></div><ArrowUpRight size={15} /></button>;
                })}
              </div>
              <div className="agent-capabilities"><span><Database size={13} />Permission-aware schema</span><span><Play size={13} />Executable SQL</span><span><BarChart3 size={13} />Charts & metrics</span><span><LayoutDashboard size={13} />Dashboard handoff</span></div>
            </div>
          ) : (
            <div className="agent-messages">
              {activeConversation.messages.map((message) => message.role === 'user' ? (
                <article key={message.id} className="agent-user-message"><div>{messageText(message)}</div><time>{formatTime(message.createdAt)}</time></article>
              ) : (
                <article key={message.id} className={cx('agent-assistant-message', `is-${message.status}`)}>
                  <header><span className="agent-assistant-avatar"><Sparkles size={15} /></span><div><strong>Pangrova Data Agent</strong><small>{message.status === 'streaming' ? 'Analyzing evidence' : message.status === 'cancelled' ? 'Analysis stopped' : message.status === 'error' ? 'Analysis failed' : 'Local analysis runtime'}</small></div>{message.latencyMs ? <time>{(message.latencyMs / 1000).toFixed(1)}s</time> : null}</header>
                  <ToolTrace message={message} />
                  <div className="agent-assistant-blocks">{message.blocks.map((block, index) => <AgentBlockView key={`${message.id}-${index}`} block={block} onRunSql={runSql} />)}</div>
                  {message.status === 'streaming' && message.blocks.length === 0 && message.tools.length === 0 ? <div className="agent-thinking agent-thinking--standalone"><span /><span /><span /><small>Understanding your question</small></div> : null}
                  {message.status === 'complete' ? <div className="agent-message-actions"><Button size="sm" icon={Copy} onClick={() => copyAnswer(message)}>Copy answer</Button>{message.blocks.some((block) => block.type === 'chart' || block.type === 'metrics') ? <Button size="sm" icon={LayoutDashboard} onClick={() => addToDashboard(message)}>Add to dashboard</Button> : null}</div> : null}
                  {message.status === 'cancelled' ? <div className="agent-cancelled-note">Stopped locally. No partial answer was published.</div> : null}
                </article>
              ))}
              {lastAssistant && activeConversation.messages[activeConversation.messages.length - 1]?.id === lastAssistant.id ? <div className="agent-followups"><span>Continue with</span>{['Explain the SQL', 'Find anomalies', 'Suggest a dashboard'].map((prompt) => <button key={prompt} type="button" onClick={() => sendPrompt(prompt)}>{prompt}<ArrowUpRight size={12} /></button>)}</div> : null}
            </div>
          )}
          {showJumpToLatest ? <button type="button" className="agent-jump-latest" onClick={jumpToLatest}><ArrowDown size={13} />Jump to latest</button> : null}
        </div>

        {activeConversation && activeConversation.messages.length > 0 ? <div className="agent-composer-dock"><AgentComposer value={input} onChange={setInput} onSend={() => sendPrompt()} onStop={runtime.stop} running={running} context={activeContext} onOpenContext={() => setContextOpen(true)} /></div> : null}
      </section>

      {contextOpen ? <>{narrowContext ? <button type="button" className="agent-context-backdrop" aria-label="Close context panel" onClick={() => setContextOpen(false)} /> : null}<AgentContextPanel context={activeContext} onChange={updateContext} preferences={dataAgentPreferences} onPreferencesChange={updatePreferences} onClose={() => setContextOpen(false)} /></> : null}
      {conversationsOpen ? <button type="button" className="agent-conversations-backdrop" aria-label="Close conversations" onClick={() => setConversationsOpen(false)} /> : null}

      <Modal open={Boolean(renameId)} onClose={() => setRenameId(undefined)} title="Rename analysis" description="Use a short, searchable name for this conversation." size="sm" footer={(<><Button onClick={() => setRenameId(undefined)}>Cancel</Button><Button variant="primary" icon={Check} disabled={!renameValue.trim()} onClick={confirmRename}>Save name</Button></>)}><Field label="Analysis name"><input className="input" value={renameValue} onChange={(event) => setRenameValue(event.target.value)} autoFocus /></Field></Modal>
      <Modal open={Boolean(deleteId)} onClose={() => setDeleteId(undefined)} title="Delete analysis?" description="The conversation and its local evidence cards will be removed." size="sm" footer={(<><Button onClick={() => setDeleteId(undefined)}>Cancel</Button><Button variant="danger" icon={Trash2} onClick={confirmDelete}>Delete analysis</Button></>)}><p className="confirm-copy"><strong>{deleteTarget?.title}</strong> will be removed from this browser.</p></Modal>
    </div>
  );
}

function ShieldNote() {
  return <div className="agent-privacy-note"><Sparkles size={14} /><span><strong>Local-first analysis</strong><small>No credentials or model keys in browser storage.</small></span></div>;
}
