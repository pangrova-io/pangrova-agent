export type PageId = 'workbench' | 'data-agent' | 'saved' | 'dashboards' | 'agent' | 'settings';

export type ThemePreference = 'dark' | 'light' | 'system';
export type Environment = 'Development' | 'Staging' | 'Production';
export type AuthType = 'Bearer' | 'Basic' | 'mTLS';
export type ConnectionStatus = 'connected' | 'disconnected' | 'error';

export interface Connection {
  id: string;
  name: string;
  coordinatorUrls: string[];
  defaultCatalog: string;
  defaultSchema: string;
  authType: AuthType;
  environment: Environment;
  tlsMode: 'system' | 'pinned' | 'insecure';
  readOnlyRole: boolean;
  keychainRef?: string;
  status: ConnectionStatus;
  latencyMs?: number;
  color: string;
}

export interface TableColumn {
  name: string;
  type: string;
  nullable?: boolean;
  description?: string;
}

export interface TableMeta {
  name: string;
  kind: 'TABLE' | 'VIEW';
  description: string;
  rowCount?: number;
  columns: TableColumn[];
}

export interface SchemaMeta {
  name: string;
  tables: TableMeta[];
}

export interface CatalogMeta {
  name: string;
  schemas: SchemaMeta[];
}

export type QueryState =
  | 'draft'
  | 'submitting'
  | 'accepted'
  | 'queued'
  | 'planning'
  | 'scheduling'
  | 'running'
  | 'finishing'
  | 'streaming'
  | 'finished'
  | 'cancelling'
  | 'cancelled'
  | 'failed'
  | 'outcome-unknown'
  | 'result-expired'
  | 'result-claimed';

export type ResultValue = string | number | boolean | null;
export type ResultRow = Record<string, ResultValue>;

export interface QueryResult {
  columns: TableColumn[];
  rows: ResultRow[];
  rowsRead: number;
  rowsRetained: number;
  truncated: boolean;
  bytes: number;
  claimedAt: string;
  source: 'demo-flight';
}

export interface ProfileStage {
  name: string;
  status: 'completed' | 'running' | 'skipped';
  startMs: number;
  durationMs: number;
  rows: number;
  workers: number;
}

export interface QueryProfile {
  wallTimeMs: number;
  cpuTimeMs: number;
  rowsRead: number;
  rowsReturned: number;
  peakMemoryMb: number;
  spilledMb: number;
  shuffleMb: number;
  attempts: number;
  stages: ProfileStage[];
}

export interface QueryTab {
  id: string;
  title: string;
  sql: string;
  connectionId: string;
  catalog: string;
  schema: string;
  state: QueryState;
  queryId?: string;
  submittedAt?: string;
  finishedAt?: string;
  durationMs?: number;
  error?: string;
  notice?: string;
  result?: QueryResult;
  profile?: QueryProfile;
  resultOwner: 'idle' | 'shared';
  draftSavedAt?: string;
}

export interface SavedQuery {
  id: string;
  name: string;
  sql: string;
  connectionId: string;
  catalog: string;
  schema: string;
  tags: string[];
  updatedAt: string;
}

export interface HistoryEntry {
  id: string;
  queryId?: string;
  sql: string;
  connectionId: string;
  state: QueryState;
  startedAt: string;
  durationMs: number;
  rowsRead: number;
}

export type WidgetType = 'metric' | 'line' | 'bars' | 'table';
export type WidgetSize = 'small' | 'medium' | 'large';

export type WidgetData =
  | { kind: 'metric'; value: string; delta?: string; trend?: 'up' | 'down' | 'neutral'; caption: string }
  | { kind: 'series'; labels: string[]; values: number[]; unit?: string }
  | { kind: 'bars'; labels: string[]; values: number[]; unit?: string }
  | { kind: 'table'; columns: string[]; rows: ResultValue[][] };

export interface DashboardWidget {
  id: string;
  title: string;
  type: WidgetType;
  query: string;
  size: WidgetSize;
  status: 'ready' | 'loading' | 'error';
  data: WidgetData;
  error?: string;
  updatedAt?: string;
}

export interface Dashboard {
  id: string;
  name: string;
  description: string;
  connectionId: string;
  widgets: DashboardWidget[];
  updatedAt: string;
}

export type AgentAccessMode = 'blocked' | 'show' | 'read';

export interface AgentPolicy {
  enabled: boolean;
  connectionId: string;
  mode: AgentAccessMode;
  allowedCatalogs: string[];
  allowedSchemas: string[];
  maxRows: number;
  maxBytes: number;
  timeoutSeconds: number;
  redactedFields: string[];
  requireReadOnlyRole: boolean;
}

export type AuditDecision = 'allowed' | 'blocked' | 'redacted';

export interface AgentAuditEntry {
  id: string;
  timestamp: string;
  tool: 'schema' | 'query' | 'explain' | 'profile';
  decision: AuditDecision;
  summary: string;
  queryId?: string;
}

export interface AppSettings {
  theme: ThemePreference;
  reduceMotion: boolean;
  autoSaveDrafts: boolean;
  confirmRunningClose: boolean;
  density: 'comfortable' | 'compact';
  pageSize: number;
}

export type DataAgentMessageStatus = 'streaming' | 'complete' | 'cancelled' | 'error';

export type DataAgentBlock =
  | { type: 'text'; content: string }
  | { type: 'sql'; content: string; label?: string }
  | { type: 'metrics'; items: Array<{ label: string; value: string; delta?: string; trend?: 'up' | 'down' | 'neutral'; caption?: string }> }
  | { type: 'chart'; title: string; kind: 'line' | 'bars'; labels: string[]; values: number[]; unit?: string }
  | { type: 'insight'; tone: 'positive' | 'warning' | 'neutral'; title: string; content: string }
  | { type: 'citations'; sources: Array<{ label: string; detail: string }> }
  | { type: 'error'; content: string };

export interface DataAgentToolStep {
  id: string;
  name: string;
  detail: string;
  status: 'running' | 'complete' | 'error';
  durationMs?: number;
}

export interface DataAgentMessage {
  id: string;
  role: 'user' | 'assistant';
  createdAt: string;
  blocks: DataAgentBlock[];
  tools: DataAgentToolStep[];
  status: DataAgentMessageStatus;
  latencyMs?: number;
}

export interface DataAgentContext {
  connectionId: string;
  catalog: string;
  schema: string;
  tableNames: string[];
  sql?: string;
  queryId?: string;
  resultSummary?: {
    rowsRead: number;
    rowsRetained: number;
    truncated: boolean;
  };
}

export interface DataAgentConversation {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  context: DataAgentContext;
  messages: DataAgentMessage[];
  status: 'idle' | 'running';
}

export interface DataAgentPreferences {
  responseStyle: 'concise' | 'detailed';
  rowLimit: number;
  includeSchema: boolean;
  redactSensitive: boolean;
}

export interface DataAgentLaunchRequest {
  id: string;
  prompt: string;
  context?: DataAgentContext;
}

export type DataAgentRuntimeEvent =
  | { type: 'tool-start'; id: string; name: string; detail: string }
  | { type: 'tool-complete'; id: string; detail: string; durationMs: number; status?: 'complete' | 'error' }
  | { type: 'text-delta'; delta: string }
  | { type: 'block'; block: DataAgentBlock }
  | { type: 'done'; latencyMs: number }
  | { type: 'error'; message: string };

export interface DataAgentProvider {
  id: string;
  label: string;
  stream(input: {
    prompt: string;
    context: DataAgentContext;
    preferences: DataAgentPreferences;
    signal: AbortSignal;
  }): AsyncGenerator<DataAgentRuntimeEvent>;
}

export interface ToastMessage {
  id: string;
  type: 'success' | 'info' | 'warning' | 'error';
  title: string;
  message?: string;
}
