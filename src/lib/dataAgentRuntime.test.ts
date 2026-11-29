import { describe, expect, it } from 'vitest';
import { initialDataAgentPreferences } from '../data/mockData';
import { createLocalDataAgentProvider, planDataAgentAnswer } from './dataAgentRuntime';
import type { DataAgentContext, DataAgentRuntimeEvent } from '../types';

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

  it('honors a smaller analysis row budget', () => {
    const plan = planDataAgentAnswer('Show revenue trend', context, { ...initialDataAgentPreferences, rowLimit: 100 });
    expect(plan.sql).toContain('LIMIT 100');
  });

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
  it('emits tools, streamed text, structured blocks, and completion', async () => {
    const provider = createLocalDataAgentProvider({ delayMs: 0 });
    const controller = new AbortController();
    const events: DataAgentRuntimeEvent[] = [];
    for await (const event of provider.stream({ prompt: 'Find anomalies in event traffic', context, preferences: initialDataAgentPreferences, signal: controller.signal })) {
      events.push(event);
    }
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
