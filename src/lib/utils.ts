import { createWidgetData } from '../data/mockData';
import type { Dashboard, DashboardWidget, QueryState, ResultRow, TableColumn, WidgetType } from '../types';

export function cx(...values: Array<string | false | null | undefined>): string {
  return values.filter(Boolean).join(' ');
}

export function formatNumber(value: number): string {
  return new Intl.NumberFormat('en-US').format(value);
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatDuration(ms: number): string {
  if (ms < 1000) return `${ms} ms`;
  return `${(ms / 1000).toFixed(ms < 10_000 ? 2 : 1)} s`;
}

export function formatTime(value?: string): string {
  if (!value) return '—';
  return new Intl.DateTimeFormat('en-US', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).format(new Date(value));
}

export function formatDate(value?: string): string {
  if (!value) return '—';
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(new Date(value));
}

export function makeId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}${Math.floor(Math.random() * 10000).toString(36)}`;
}

export function isQueryActive(state: QueryState): boolean {
  return ['submitting', 'accepted', 'queued', 'planning', 'scheduling', 'running', 'finishing', 'streaming', 'cancelling'].includes(state);
}

export function queryStateLabel(state: QueryState): string {
  const labels: Record<QueryState, string> = {
    draft: 'Draft',
    submitting: 'Submitting',
    accepted: 'Accepted',
    queued: 'Queued',
    planning: 'Planning',
    scheduling: 'Scheduling',
    running: 'Running',
    finishing: 'Finishing',
    streaming: 'Streaming',
    finished: 'Finished',
    cancelling: 'Cancelling',
    cancelled: 'Cancelled',
    failed: 'Failed',
    'outcome-unknown': 'Outcome unknown',
    'result-expired': 'Result expired',
    'result-claimed': 'Result claimed',
  };
  return labels[state];
}

export function isWriteSql(sql: string): boolean {
  return /^\s*(insert|update|delete|merge|overwrite|create|drop|alter|truncate|grant|revoke|call|execute)\b/i.test(sql.trim());
}

function csvCell(value: unknown): string {
  let text = value === null || value === undefined ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

export function toCsv(rows: ResultRow[], columns: TableColumn[], formulaProtection = true): string {
  const header = columns.map((column) => csvCell(column.name)).join(',');
  const body = rows.map((row) => columns.map((column) => {
    const value = row[column.name];
    if (!formulaProtection) return `"${String(value ?? '').replace(/"/g, '""')}"`;
    return csvCell(value);
  }).join(','));
  return [header, ...body].join('\n');
}

export function toJsonl(rows: ResultRow[]): string {
  return rows.map((row) => JSON.stringify(row)).join('\n');
}

export function downloadText(filename: string, content: string, mime = 'text/plain'): void {
  const blob = new Blob([content], { type: `${mime};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function storageSize(): number {
  try {
    return Object.keys(localStorage).reduce((total, key) => total + (localStorage.getItem(key)?.length ?? 0), 0);
  } catch {
    return 0;
  }
}

export function dashboardFile(dashboard: Dashboard): string {
  return JSON.stringify({
    schemaVersion: 1,
    id: dashboard.id,
    name: dashboard.name,
    description: dashboard.description,
    connectionAlias: dashboard.connectionId,
    widgets: dashboard.widgets.map(({ id, title, type, query, size }) => ({ id, title, type, query, size })),
  }, null, 2);
}

export function parseDashboardFile(content: string): Dashboard {
  const parsed: unknown = JSON.parse(content);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Dashboard file must contain an object.');
  const record = parsed as Record<string, unknown>;
  if (record.schemaVersion !== 1) throw new Error('Unsupported dashboard schema version.');
  if (typeof record.name !== 'string' || !record.name.trim() || !Array.isArray(record.widgets)) {
    throw new Error('Dashboard name and widgets are required.');
  }
  const allowedTypes = new Set(['metric', 'line', 'bars', 'table']);
  const allowedSizes = new Set(['small', 'medium', 'large']);
  const widgets = record.widgets.map((value, index): DashboardWidget => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`Widget ${index + 1} is invalid.`);
    const widget = value as Record<string, unknown>;
    if (typeof widget.type !== 'string' || !allowedTypes.has(widget.type)) throw new Error(`Widget ${index + 1} has an unsupported type.`);
    if (typeof widget.size !== 'string' || !allowedSizes.has(widget.size)) throw new Error(`Widget ${index + 1} has an unsupported size.`);
    if (typeof widget.title !== 'string' || !widget.title.trim() || typeof widget.query !== 'string') {
      throw new Error(`Widget ${index + 1} is missing a title or query.`);
    }
    const type = widget.type as WidgetType;
    return {
      id: typeof widget.id === 'string' ? widget.id : makeId('widget'),
      title: widget.title,
      type,
      query: widget.query,
      size: widget.size as DashboardWidget['size'],
      status: 'ready',
      data: createWidgetData(type),
      updatedAt: new Date().toISOString(),
    };
  });
  const connectionId = typeof record.connectionAlias === 'string'
    ? record.connectionAlias
    : typeof record.connectionId === 'string' ? record.connectionId : '';
  return {
    id: typeof record.id === 'string' ? record.id : makeId('dashboard'),
    name: record.name,
    description: typeof record.description === 'string' ? record.description : '',
    connectionId,
    widgets,
    updatedAt: new Date().toISOString(),
  };
}
