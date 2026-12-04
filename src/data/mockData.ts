import type {
  AgentAuditEntry,
  AgentPolicy,
  AppSettings,
  CatalogMeta,
  Connection,
  Dashboard,
  DataAgentPreferences,
  HistoryEntry,
  QueryProfile,
  QueryResult,
  QueryTab,
  ResultRow,
  SavedQuery,
  TableMeta,
  WidgetData,
  WidgetType,
} from '../types';

const eventColumns: TableMeta['columns'] = [
  { name: 'event_id', type: 'STRING', description: 'Stable event identifier' },
  { name: 'event_time', type: 'TIMESTAMP', description: 'Event time in UTC' },
  { name: 'event_name', type: 'STRING' },
  { name: 'user_id', type: 'STRING' },
  { name: 'country', type: 'STRING' },
  { name: 'device', type: 'STRING' },
  { name: 'revenue', type: 'DECIMAL(12,2)', nullable: true },
];

const customerColumns: TableMeta['columns'] = [
  { name: 'customer_id', type: 'STRING' },
  { name: 'customer_name', type: 'STRING' },
  { name: 'segment', type: 'STRING' },
  { name: 'country', type: 'STRING' },
  { name: 'lifetime_value', type: 'DECIMAL(12,2)' },
  { name: 'created_at', type: 'TIMESTAMP' },
];

const orderColumns: TableMeta['columns'] = [
  { name: 'order_id', type: 'STRING' },
  { name: 'customer_id', type: 'STRING' },
  { name: 'order_time', type: 'TIMESTAMP' },
  { name: 'status', type: 'STRING' },
  { name: 'amount', type: 'DECIMAL(12,2)' },
  { name: 'currency', type: 'STRING' },
];

const dailyColumns: TableMeta['columns'] = [
  { name: 'metric_date', type: 'DATE' },
  { name: 'active_users', type: 'BIGINT' },
  { name: 'orders', type: 'BIGINT' },
  { name: 'revenue', type: 'DECIMAL(12,2)' },
  { name: 'conversion_rate', type: 'DOUBLE' },
];

export const demoCatalogs: CatalogMeta[] = [
  {
    name: 'iceberg',
    schemas: [
      {
        name: 'analytics',
        tables: [
          { name: 'events', kind: 'TABLE', description: 'Product interaction events', rowCount: 1284930, columns: eventColumns },
          { name: 'customers', kind: 'TABLE', description: 'Customer profile and lifetime value', rowCount: 84210, columns: customerColumns },
          { name: 'orders', kind: 'TABLE', description: 'Completed and pending orders', rowCount: 326540, columns: orderColumns },
          { name: 'daily_metrics', kind: 'VIEW', description: 'Daily business metrics', rowCount: 1460, columns: dailyColumns },
        ],
      },
      {
        name: 'finance',
        tables: [
          { name: 'daily_revenue', kind: 'VIEW', description: 'Finance-approved daily revenue', rowCount: 1460, columns: dailyColumns },
        ],
      },
    ],
  },
  {
    name: 'system',
    schemas: [
      {
        name: 'information_schema',
        tables: [
          {
            name: 'tables',
            kind: 'VIEW',
            description: 'Visible table metadata',
            columns: [
              { name: 'table_catalog', type: 'STRING' },
              { name: 'table_schema', type: 'STRING' },
              { name: 'table_name', type: 'STRING' },
              { name: 'table_type', type: 'STRING' },
            ],
          },
        ],
      },
    ],
  },
];

export const initialConnections: Connection[] = [
  {
    id: 'conn-local',
    name: 'Local Standalone',
    coordinatorUrls: ['http://localhost:8080'],
    defaultCatalog: 'iceberg',
    defaultSchema: 'analytics',
    authType: 'Bearer',
    environment: 'Development',
    tlsMode: 'insecure',
    readOnlyRole: true,
    keychainRef: 'keychain://pangrova/local-bearer',
    status: 'connected',
    latencyMs: 18,
    color: '#a78bfa',
  },
  {
    id: 'conn-warehouse',
    name: 'Analytics Warehouse',
    coordinatorUrls: ['https://coordinator.pangrova.example.com'],
    defaultCatalog: 'iceberg',
    defaultSchema: 'analytics',
    authType: 'mTLS',
    environment: 'Production',
    tlsMode: 'system',
    readOnlyRole: true,
    keychainRef: 'keychain://pangrova/warehouse-mtls',
    status: 'connected',
    latencyMs: 42,
    color: '#7aa7ff',
  },
  {
    id: 'conn-sandbox',
    name: 'Integration Sandbox',
    coordinatorUrls: ['https://sandbox.pangrova.example.com'],
    defaultCatalog: 'iceberg',
    defaultSchema: 'analytics',
    authType: 'Basic',
    environment: 'Staging',
    tlsMode: 'system',
    readOnlyRole: true,
    keychainRef: 'keychain://pangrova/sandbox-basic',
    status: 'disconnected',
    color: '#d7a85b',
  },
];

export const initialQueryTabs: QueryTab[] = [
  {
    id: 'tab-events',
    title: 'Events overview',
    sql: `SELECT\n  event_name,\n  country,\n  COUNT(*) AS event_count,\n  SUM(revenue) AS revenue\nFROM iceberg.analytics.events\nWHERE event_time >= TIMESTAMP '2026-11-01 00:00:00'\nGROUP BY event_name, country\nORDER BY event_count DESC\nLIMIT 100;`,
    connectionId: 'conn-local',
    catalog: 'iceberg',
    schema: 'analytics',
    state: 'draft',
    resultOwner: 'idle',
    draftSavedAt: '2026-11-29T20:18:00.000Z',
  },
];

export const initialSavedQueries: SavedQuery[] = [
  {
    id: 'saved-revenue',
    name: 'Daily revenue trend',
    sql: `SELECT\n  metric_date,\n  revenue,\n  orders,\n  conversion_rate\nFROM iceberg.analytics.daily_metrics\nORDER BY metric_date DESC\nLIMIT 90;`,
    connectionId: 'conn-local',
    catalog: 'iceberg',
    schema: 'analytics',
    tags: ['finance', 'daily'],
    updatedAt: '2026-11-29T16:42:00.000Z',
  },
  {
    id: 'saved-customers',
    name: 'High-value customers',
    sql: `SELECT\n  customer_id,\n  customer_name,\n  segment,\n  country,\n  lifetime_value\nFROM iceberg.analytics.customers\nWHERE lifetime_value > 10000\nORDER BY lifetime_value DESC\nLIMIT 200;`,
    connectionId: 'conn-warehouse',
    catalog: 'iceberg',
    schema: 'analytics',
    tags: ['customers', 'segments'],
    updatedAt: '2026-11-28T09:15:00.000Z',
  },
  {
    id: 'saved-failed-orders',
    name: 'Order health check',
    sql: `SELECT\n  status,\n  COUNT(*) AS order_count,\n  SUM(amount) AS total_amount\nFROM iceberg.analytics.orders\nGROUP BY status\nORDER BY order_count DESC;`,
    connectionId: 'conn-local',
    catalog: 'iceberg',
    schema: 'analytics',
    tags: ['operations'],
    updatedAt: '2026-11-27T18:05:00.000Z',
  },
];

export const initialHistory: HistoryEntry[] = [
  {
    id: 'history-1',
    queryId: 'demo_q_9f31',
    sql: 'SELECT * FROM iceberg.analytics.events LIMIT 100;',
    connectionId: 'conn-local',
    state: 'finished',
    startedAt: '2026-11-29T15:32:00.000Z',
    durationMs: 1840,
    rowsRead: 100,
  },
  {
    id: 'history-2',
    queryId: 'demo_q_9e88',
    sql: 'SELECT * FROM iceberg.analytics.orders WHERE status = \'FAILED\';',
    connectionId: 'conn-warehouse',
    state: 'finished',
    startedAt: '2026-11-29T14:18:00.000Z',
    durationMs: 3220,
    rowsRead: 1842,
  },
  {
    id: 'history-3',
    queryId: 'demo_q_9d12',
    sql: 'SELECT * FROM iceberg.finance.daily_revenue LIMIT 500;',
    connectionId: 'conn-local',
    state: 'cancelled',
    startedAt: '2026-11-29T11:06:00.000Z',
    durationMs: 970,
    rowsRead: 0,
  },
];

const revenueWidget = {
  id: 'widget-revenue',
  title: 'Revenue',
  type: 'metric' as const,
  query: 'SELECT SUM(revenue) FROM iceberg.analytics.daily_metrics',
  size: 'small' as const,
  status: 'ready' as const,
  data: { kind: 'metric' as const, value: '$284.6K', delta: '+12.8%', trend: 'up' as const, caption: 'vs. previous 30 days' },
  updatedAt: '2026-11-29T15:30:00.000Z',
};

export const initialDashboards: Dashboard[] = [
  {
    id: 'dash-overview',
    name: 'Commerce overview',
    description: 'Daily revenue, order health, and acquisition signals.',
    connectionId: 'conn-local',
    updatedAt: '2026-11-29T15:30:00.000Z',
    widgets: [
      revenueWidget,
      {
        id: 'widget-orders',
        title: 'Orders',
        type: 'metric',
        query: 'SELECT COUNT(*) FROM iceberg.analytics.orders',
        size: 'small',
        status: 'ready',
        data: { kind: 'metric', value: '8,421', delta: '+6.4%', trend: 'up', caption: 'last 30 days' },
        updatedAt: '2026-11-29T15:30:00.000Z',
      },
      {
        id: 'widget-conversion',
        title: 'Conversion rate',
        type: 'metric',
        query: 'SELECT AVG(conversion_rate) FROM iceberg.analytics.daily_metrics',
        size: 'small',
        status: 'ready',
        data: { kind: 'metric', value: '3.82%', delta: '-0.3%', trend: 'down', caption: 'vs. previous period' },
        updatedAt: '2026-11-29T15:30:00.000Z',
      },
      {
        id: 'widget-trend',
        title: 'Revenue trend',
        type: 'line',
        query: 'SELECT metric_date, revenue FROM iceberg.analytics.daily_metrics',
        size: 'large',
        status: 'ready',
        data: {
          kind: 'series',
          labels: ['Nov 1', 'Nov 5', 'Nov 9', 'Nov 13', 'Nov 17', 'Nov 21', 'Nov 25', 'Nov 29'],
          values: [22, 28, 25, 36, 33, 43, 39, 48],
          unit: 'K',
        },
        updatedAt: '2026-11-29T15:30:00.000Z',
      },
      {
        id: 'widget-channel',
        title: 'Events by channel',
        type: 'bars',
        query: 'SELECT device, COUNT(*) FROM iceberg.analytics.events GROUP BY device',
        size: 'medium',
        status: 'ready',
        data: { kind: 'bars', labels: ['Web', 'iOS', 'Android', 'Desktop'], values: [62, 18, 13, 7], unit: '%' },
        updatedAt: '2026-11-29T15:30:00.000Z',
      },
      {
        id: 'widget-countries',
        title: 'Top countries',
        type: 'table',
        query: 'SELECT country, COUNT(*) FROM iceberg.analytics.events GROUP BY country',
        size: 'medium',
        status: 'ready',
        data: {
          kind: 'table',
          columns: ['Country', 'Events'],
          rows: [['United States', '42.8K'], ['Germany', '18.2K'], ['Japan', '12.4K'], ['United Kingdom', '9.6K']],
        },
        updatedAt: '2026-11-29T15:30:00.000Z',
      },
    ],
  },
  {
    id: 'dash-ops',
    name: 'Operations health',
    description: 'Query reliability and cluster-facing workload signals.',
    connectionId: 'conn-warehouse',
    updatedAt: '2026-11-28T12:20:00.000Z',
    widgets: [
      {
        id: 'widget-success',
        title: 'Successful queries',
        type: 'metric',
        query: 'SELECT COUNT(*) FROM system.queries WHERE state = \'FINISHED\'',
        size: 'small',
        status: 'ready',
        data: { kind: 'metric', value: '99.2%', delta: '+0.4%', trend: 'up', caption: 'last 24 hours' },
      },
      {
        id: 'widget-latency',
        title: 'P95 latency',
        type: 'line',
        query: 'SELECT percentile(wall_time, 0.95) FROM system.queries',
        size: 'large',
        status: 'ready',
        data: { kind: 'series', labels: ['00:00', '04:00', '08:00', '12:00', '16:00', '20:00'], values: [2.1, 2.4, 3.2, 2.8, 3.6, 2.9], unit: 's' },
      },
    ],
  },
];

export const initialAgentPolicy: AgentPolicy = {
  enabled: false,
  connectionId: 'conn-local',
  mode: 'read',
  allowedCatalogs: ['iceberg'],
  allowedSchemas: ['analytics'],
  maxRows: 500,
  maxBytes: 5,
  timeoutSeconds: 30,
  redactedFields: ['customer_name', 'user_id'],
  requireReadOnlyRole: true,
};

export const initialAgentAudit: AgentAuditEntry[] = [
  {
    id: 'audit-1',
    timestamp: '2026-11-29T14:42:00.000Z',
    tool: 'query',
    decision: 'redacted',
    summary: 'Read iceberg.analytics.customers; redacted customer_name and user_id',
    queryId: 'demo_agent_71c2',
  },
  {
    id: 'audit-2',
    timestamp: '2026-11-29T14:39:00.000Z',
    tool: 'schema',
    decision: 'blocked',
    summary: 'Denied iceberg.finance; schema is outside the allowlist',
  },
  {
    id: 'audit-3',
    timestamp: '2026-11-29T14:36:00.000Z',
    tool: 'query',
    decision: 'allowed',
    summary: 'Read iceberg.analytics.daily_metrics with a 100-row cap',
    queryId: 'demo_agent_7190',
  },
];

export const initialSettings: AppSettings = {
  theme: 'dark',
  reduceMotion: false,
  autoSaveDrafts: true,
  confirmRunningClose: true,
  density: 'comfortable',
  pageSize: 25,
};

export const initialDataAgentPreferences: DataAgentPreferences = {
  responseStyle: 'concise',
  rowLimit: 500,
  includeSchema: true,
  redactSensitive: true,
};

const countries = ['United States', 'Germany', 'Japan', 'United Kingdom', 'France', 'Canada', 'Australia', 'Singapore'];
const devices = ['Web', 'iOS', 'Android', 'Desktop'];
const eventNames = ['page_view', 'product_view', 'add_to_cart', 'checkout_started', 'purchase'];
const segments = ['Enterprise', 'Growth', 'Starter'];
const statuses = ['COMPLETED', 'PENDING', 'FAILED', 'REFUNDED'];

function isoAt(base: string, minutes: number): string {
  return new Date(new Date(base).getTime() + minutes * 60_000).toISOString();
}

function generateRows(table: string, count: number): ResultRow[] {
  return Array.from({ length: count }, (_, index): ResultRow => {
    const sequence = index + 1;
    const country = countries[index % countries.length];
    if (table === 'customers') {
      return {
        customer_id: `cus_${String(sequence).padStart(6, '0')}`,
        customer_name: `Customer ${String(sequence).padStart(4, '0')}`,
        segment: segments[index % segments.length],
        country,
        lifetime_value: Math.round((800 + ((index * 137) % 22000)) * 100) / 100,
        created_at: isoAt('2026-01-01T00:00:00.000Z', index * 173),
      };
    }
    if (table === 'orders') {
      return {
        order_id: `ord_${String(sequence).padStart(6, '0')}`,
        customer_id: `cus_${String((index % 840) + 1).padStart(6, '0')}`,
        order_time: isoAt('2026-11-01T00:00:00.000Z', index * 11),
        status: statuses[index % statuses.length],
        amount: Math.round((24 + ((index * 47) % 1200)) * 100) / 100,
        currency: index % 9 === 0 ? 'EUR' : 'USD',
      };
    }
    if (table === 'daily_metrics' || table === 'daily_revenue') {
      return {
        metric_date: `2026-${String(Math.floor(index / 28) + 1).padStart(2, '0')}-${String((index % 28) + 1).padStart(2, '0')}`,
        active_users: 8200 + ((index * 431) % 7600),
        orders: 180 + ((index * 17) % 420),
        revenue: Math.round((6200 + ((index * 379) % 14000)) * 100) / 100,
        conversion_rate: Math.round((0.021 + ((index * 7) % 28) / 1000) * 10000) / 10000,
      };
    }
    return {
      event_id: `evt_${String(sequence).padStart(7, '0')}`,
      event_time: isoAt('2026-11-01T00:00:00.000Z', index * 7),
      event_name: eventNames[index % eventNames.length],
      user_id: `usr_${String((index % 4200) + 1).padStart(6, '0')}`,
      country,
      device: devices[index % devices.length],
      revenue: index % 3 === 0 ? Math.round((9 + ((index * 13) % 480)) * 100) / 100 : null,
    };
  });
}

function findTable(name: string): TableMeta | undefined {
  for (const catalog of demoCatalogs) {
    for (const schema of catalog.schemas) {
      const table = schema.tables.find((candidate) => candidate.name === name);
      if (table) return table;
    }
  }
  return undefined;
}

function tableFromSql(sql: string): TableMeta {
  const normalized = sql.toLowerCase();
  const preferred = ['daily_metrics', 'daily_revenue', 'customers', 'orders', 'events', 'tables'];
  const mentioned = preferred.filter((name) => normalized.includes(name));
  return mentioned.map(findTable).find(Boolean) ?? findTable('events')!;
}

const MAX_PREVIEW_ROWS = 500;

export function buildMockResult(sql: string, _queryId: string, maxPreviewRows = MAX_PREVIEW_ROWS): QueryResult {
  const table = tableFromSql(sql);
  const limitMatch = sql.match(/\blimit\s+(\d+)/i);
  const explicitLimit = limitMatch ? Number(limitMatch[1]) : undefined;
  const previewLimit = Number.isNaN(maxPreviewRows) ? MAX_PREVIEW_ROWS : Math.max(0, Math.floor(maxPreviewRows));
  const retained = Math.min(explicitLimit ?? MAX_PREVIEW_ROWS, previewLimit, MAX_PREVIEW_ROWS);
  const rowsRead = explicitLimit ?? table.rowCount ?? MAX_PREVIEW_ROWS;

  if (/^\s*show\b/i.test(sql)) {
    const rows: ResultRow[] = [];
    let tableCount = 0;
    for (const catalog of demoCatalogs) {
      for (const schema of catalog.schemas) {
        tableCount += schema.tables.length;
        for (const item of schema.tables.slice(0, retained - rows.length)) {
          rows.push({
            table_catalog: catalog.name,
            table_schema: schema.name,
            table_name: item.name,
            table_type: item.kind,
          });
        }
      }
    }
    return {
      columns: [
        { name: 'table_catalog', type: 'STRING' },
        { name: 'table_schema', type: 'STRING' },
        { name: 'table_name', type: 'STRING' },
        { name: 'table_type', type: 'STRING' },
      ],
      rows,
      rowsRead: tableCount,
      rowsRetained: rows.length,
      truncated: tableCount > rows.length,
      bytes: 1840,
      claimedAt: new Date().toISOString(),
      source: 'demo-flight',
    };
  }

  if (/^\s*describe\b/i.test(sql)) {
    const rows = table.columns.slice(0, retained).map((column) => ({
      column_name: column.name,
      data_type: column.type,
      nullable: column.nullable ? 'YES' : 'NO',
    }));
    return {
      columns: [
        { name: 'column_name', type: 'STRING' },
        { name: 'data_type', type: 'STRING' },
        { name: 'nullable', type: 'STRING' },
      ],
      rows,
      rowsRead: table.columns.length,
      rowsRetained: rows.length,
      truncated: table.columns.length > rows.length,
      bytes: 960,
      claimedAt: new Date().toISOString(),
      source: 'demo-flight',
    };
  }

  if (/\bcount\s*\(/i.test(sql) && !/\bgroup\s+by\b/i.test(sql)) {
    const rows = retained > 0 ? [{ count: rowsRead }] : [];
    return {
      columns: [{ name: 'count', type: 'BIGINT' }],
      rows,
      rowsRead,
      rowsRetained: rows.length,
      truncated: rows.length === 0 && explicitLimit !== 0,
      bytes: rows.length * 32,
      claimedAt: new Date().toISOString(),
      source: 'demo-flight',
    };
  }

  if (/\bgroup\s+by\b/i.test(sql)) {
    const groupColumn = normalizedColumn(sql, 'event_name') ?? 'event_name';
    const rows = Array.from({ length: Math.min(retained, eventNames.length * countries.length) }, (_, index) => ({
      [groupColumn]: eventNames[index % eventNames.length],
      country: countries[index % countries.length],
      event_count: 1200 + ((index * 379) % 28000),
      revenue: Math.round((4200 + ((index * 821) % 86000)) * 100) / 100,
    }));
    return {
      columns: [
        { name: groupColumn, type: 'STRING' },
        { name: 'country', type: 'STRING' },
        { name: 'event_count', type: 'BIGINT' },
        { name: 'revenue', type: 'DECIMAL(12,2)' },
      ],
      rows,
      rowsRead,
      rowsRetained: rows.length,
      truncated: rowsRead > rows.length,
      bytes: rows.length * 96,
      claimedAt: new Date().toISOString(),
      source: 'demo-flight',
    };
  }

  const rows = generateRows(table.name, retained);
  return {
    columns: table.columns,
    rows,
    rowsRead,
    rowsRetained: rows.length,
    truncated: rowsRead > rows.length,
    bytes: rows.length * 128,
    claimedAt: new Date().toISOString(),
    source: 'demo-flight',
  };
}

function normalizedColumn(sql: string, fallback: string): string | undefined {
  const match = sql.match(/\bgroup\s+by\s+([a-zA-Z_][\w.]*)/i);
  if (!match) return undefined;
  const parts = match[1].split('.');
  return parts[parts.length - 1] || fallback;
}

export function buildMockProfile(result: QueryResult, durationMs = 2840): QueryProfile {
  const rowsRead = result.rowsRead;
  return {
    wallTimeMs: durationMs,
    cpuTimeMs: Math.round(durationMs * 2.7),
    rowsRead,
    rowsReturned: result.rowsRetained,
    peakMemoryMb: Math.max(84, Math.round(rowsRead / 8200)),
    spilledMb: rowsRead > 500_000 ? 126 : 0,
    shuffleMb: Math.round(rowsRead / 4200),
    attempts: 1,
    stages: [
      { name: 'Submit', status: 'completed', startMs: 0, durationMs: 84, rows: 0, workers: 1 },
      { name: 'Plan', status: 'completed', startMs: 84, durationMs: 216, rows: 0, workers: 1 },
      { name: 'Schedule', status: 'completed', startMs: 300, durationMs: 142, rows: 0, workers: 2 },
      { name: 'Scan', status: 'completed', startMs: 442, durationMs: 1280, rows: rowsRead, workers: 2 },
      { name: 'Aggregate', status: 'completed', startMs: 1722, durationMs: 680, rows: result.rowsRetained, workers: 2 },
      { name: 'Stream', status: 'completed', startMs: 2402, durationMs: durationMs - 2402, rows: result.rowsRetained, workers: 1 },
    ],
  };
}

export const queryIdFor = (): string => `demo_q_${Date.now().toString(36)}${Math.floor(Math.random() * 1000).toString(36)}`;

export function createWidgetData(type: WidgetType): WidgetData {
  if (type === 'metric') return { kind: 'metric', value: '12.8K', delta: '+4.2%', trend: 'up', caption: 'demo result' };
  if (type === 'line') return { kind: 'series', labels: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'], values: [18, 24, 21, 31, 28, 36, 34], unit: 'K' };
  if (type === 'bars') return { kind: 'bars', labels: ['A', 'B', 'C', 'D'], values: [42, 28, 18, 12], unit: '%' };
  return { kind: 'table', columns: ['Segment', 'Rows'], rows: [['Enterprise', '8.2K'], ['Growth', '3.4K'], ['Starter', '1.2K']] };
}
