import { afterEach, describe, expect, it, vi } from 'vitest';
import * as mockData from '../data/mockData';
import { createLocalDataAgentProvider, planDataAgentAnswer } from './dataAgentRuntime';
import type { DataAgentContext, DataAgentRuntimeEvent } from '../types';

const { initialDataAgentPreferences } = mockData;

const context: DataAgentContext = {
  connectionId: 'conn-local',
  catalog: 'iceberg',
  schema: 'analytics',
  tableNames: ['events', 'customers', 'orders', 'daily_metrics'],
};

describe('Data Agent planning', () => {
  it('creates an evidence-backed revenue analysis with a row budget', () => {
    const plan = planDataAgentAnswer('Why did revenue change this week?', context, initialDataAgentPreferences);
    expect(plan.unsafe).toBe(false);
    expect(plan.sql).toContain('iceberg.analytics.daily_metrics');
    expect(plan.sql).toContain('LIMIT 500');
    expect(plan.blocks.some((block) => block.type === 'metrics')).toBe(true);
    expect(plan.blocks.some((block) => block.type === 'chart')).toBe(true);
    expect(plan.blocks.some((block) => block.type === 'citations')).toBe(true);
  });

  it.each(['Show revenue trend', 'Find event anomalies', 'Analyze customer segments', 'Check order health'])(
    'limits the generated SELECT for %s',
    (prompt) => {
      const plan = planDataAgentAnswer(prompt, context, { ...initialDataAgentPreferences, rowLimit: 100 });
      expect(plan.sql).toMatch(/LIMIT 100;$/);
    },
  );

  it('uses the metrics table for a generic business question', () => {
    const plan = planDataAgentAnswer('Give me a business overview', context, initialDataAgentPreferences);
    expect(plan.sql).toContain('iceberg.analytics.daily_metrics');
  });

  it('responds to a greeting without inventing a query', () => {
    const plan = planDataAgentAnswer('你好', context, initialDataAgentPreferences);
    expect(plan.sql).toBe('');
    expect(plan.summary).toContain('revenue');
  });

  it('refuses write intent without producing SQL', () => {
    const plan = planDataAgentAnswer('Delete all rows from events', context, initialDataAgentPreferences);
    expect(plan.unsafe).toBe(true);
    expect(plan.sql).toBe('');
    expect(plan.blocks.some((block) => block.type === 'insight' && block.tone === 'warning')).toBe(true);
  });

  it('explains an attached Workbench result without inventing a replayable cursor', () => {
    const plan = planDataAgentAnswer('Explain the current result', {
      ...context,
      sql: 'SELECT * FROM iceberg.analytics.events LIMIT 100;',
      queryId: 'demo_q_current',
      resultSummary: { rowsRead: 100, rowsRetained: 40, truncated: true },
    }, initialDataAgentPreferences);
    expect(plan.sql).toBe('SELECT * FROM iceberg.analytics.events LIMIT 100;');
    expect(plan.summary).toContain('not a replayable cursor');
  });
});

describe('Data Agent provider stream', () => {
  afterEach(() => vi.restoreAllMocks());

  async function collectEvents(prompt: string, inputContext: DataAgentContext, rowLimit = initialDataAgentPreferences.rowLimit) {
    const provider = createLocalDataAgentProvider({ delayMs: 0 });
    const events: DataAgentRuntimeEvent[] = [];
    for await (const event of provider.stream({
      prompt,
      context: inputContext,
      preferences: { ...initialDataAgentPreferences, rowLimit },
      signal: new AbortController().signal,
    })) {
      events.push(event);
    }
    return events;
  }

  it('caps metadata previews at the reader without changing SHOW syntax', async () => {
    const events = await collectEvents('Show visible tables', context, 1);
    expect(events).toContainEqual({ type: 'block', block: {
      type: 'sql', label: 'Visible metadata', content: 'SHOW TABLES IN iceberg.analytics;',
    } });
    expect(events).toContainEqual(expect.objectContaining({
      type: 'tool-complete', id: 'preview', detail: 'Previewed 1 retained row from the local runtime',
    }));
  });

  it('explains the attached Workbench summary without opening another preview', async () => {
    const preview = vi.spyOn(mockData, 'buildMockResult');
    const sql = 'SELECT * FROM iceberg.analytics.events LIMIT 100;';
    const events = await collectEvents('Explain the current query result and highlight the most important patterns.', {
      ...context,
      sql,
      queryId: 'workbench_query',
      resultSummary: { rowsRead: 100, rowsRetained: 40, truncated: true },
    });

    expect(preview).not.toHaveBeenCalled();
    const tools = events.filter((event) => event.type === 'tool-start').map((event) => event.name);
    expect(tools).not.toContain('sql.generate');
    expect(tools).not.toContain('query.preview');
    expect(events).toContainEqual({ type: 'block', block: { type: 'sql', content: sql, label: 'Current Workbench query' } });
    expect(events).toContainEqual({ type: 'block', block: {
      type: 'metrics',
      items: expect.arrayContaining([expect.objectContaining({ label: 'Rows retained', value: '40' })]),
    } });
    expect(events).toContainEqual({ type: 'block', block: {
      type: 'citations',
      sources: expect.arrayContaining([expect.objectContaining({ label: 'workbench_query' })]),
    } });
    expect(events.at(-1)?.type).toBe('done');
  });

  it('explains Workbench SQL without fabricating a result when no summary was attached', async () => {
    const preview = vi.spyOn(mockData, 'buildMockResult');
    const sql = 'SELECT customer_id FROM iceberg.analytics.customers;';
    const events = await collectEvents('Help me analyze this SQL and suggest improvements.', { ...context, sql });

    expect(preview).not.toHaveBeenCalled();
    expect(events).toContainEqual({ type: 'block', block: { type: 'sql', content: sql, label: 'Current Workbench query' } });
    expect(events.some((event) => event.type === 'block' && event.block.type === 'metrics')).toBe(false);
    const text = events.filter((event) => event.type === 'text-delta').map((event) => event.delta).join('');
    expect(text).toMatch(/no result summary/i);
    expect(events.at(-1)?.type).toBe('done');
  });

  it('previews a fresh analysis even when Workbench SQL is attached', async () => {
    const preview = vi.spyOn(mockData, 'buildMockResult');
    const events = await collectEvents('Find anomalies in event traffic', { ...context, sql: 'SELECT 1' });
    expect(preview).toHaveBeenCalledTimes(1);
    expect(preview.mock.calls[0][0]).toContain('iceberg.analytics.events');
    expect(events).toContainEqual(expect.objectContaining({ type: 'tool-start', name: 'query.preview' }));
    expect(events[0].type).toBe('tool-start');
    expect(events.some((event) => event.type === 'text-delta')).toBe(true);
    expect(events.some((event) => event.type === 'block' && event.block.type === 'chart')).toBe(true);
    expect(events[events.length - 1].type).toBe('done');
  });

  it('stops before producing output when aborted', async () => {
    const provider = createLocalDataAgentProvider({ delayMs: 0 });
    const controller = new AbortController();
    controller.abort();
    const stream = provider.stream({ prompt: 'Show revenue', context, preferences: initialDataAgentPreferences, signal: controller.signal });
    await expect(stream.next()).rejects.toMatchObject({ name: 'AbortError' });
  });
});
