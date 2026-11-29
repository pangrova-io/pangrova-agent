import { describe, expect, it } from 'vitest';
import { initialAgentPolicy, initialConnections } from '../data/mockData';
import { evaluateAgentPolicy } from './agentPolicy';

const connection = initialConnections[0];
const enabledPolicy = { ...initialAgentPolicy, enabled: true };

describe('Agent policy', () => {
  it('blocks all tools while MCP is disabled', () => {
    const result = evaluateAgentPolicy(initialAgentPolicy, connection, { tool: 'query', target: 'iceberg.analytics.events' });
    expect(result.decision).toBe('blocked');
    expect(result.reason).toMatch(/disabled/i);
  });

  it('allows capped read-only queries', () => {
    const result = evaluateAgentPolicy(enabledPolicy, connection, {
      tool: 'query',
      target: 'iceberg.analytics.events',
      sql: 'SELECT * FROM iceberg.analytics.events LIMIT 100;',
      rowEstimate: 100,
    });
    expect(result.decision).toBe('allowed');
  });

  it('blocks schemas outside the allowlist', () => {
    const result = evaluateAgentPolicy(enabledPolicy, connection, {
      tool: 'query',
      target: 'iceberg.finance.daily_revenue',
      sql: 'SELECT * FROM iceberg.finance.daily_revenue',
    });
    expect(result.decision).toBe('blocked');
    expect(result.reason).toMatch(/allowlist/i);
  });

  it('does not expose write SQL', () => {
    const result = evaluateAgentPolicy(enabledPolicy, connection, {
      tool: 'query',
      target: 'iceberg.analytics.events',
      sql: 'DELETE FROM iceberg.analytics.events;',
    });
    expect(result.decision).toBe('blocked');
    expect(result.reason).toMatch(/write sql/i);
  });

  it('never returns rows in Show in App mode', () => {
    const result = evaluateAgentPolicy({ ...enabledPolicy, mode: 'show' }, connection, {
      tool: 'query',
      target: 'iceberg.analytics.events',
      sql: 'SELECT * FROM iceberg.analytics.events',
    });
    expect(result.decision).toBe('blocked');
    expect(result.reason).toMatch(/never returns rows/i);
  });

  it('applies caps instead of silently expanding access', () => {
    const result = evaluateAgentPolicy(enabledPolicy, connection, {
      tool: 'query',
      target: 'iceberg.analytics.events',
      sql: 'SELECT * FROM iceberg.analytics.events',
      rowEstimate: 5000,
    });
    expect(result.decision).toBe('allowed');
    expect(result.effectiveRows).toBe(500);
  });

  it('marks matching sensitive fields for redaction', () => {
    const result = evaluateAgentPolicy(enabledPolicy, connection, {
      tool: 'query',
      target: 'iceberg.analytics.customers',
      sql: 'SELECT customer_id, customer_name FROM iceberg.analytics.customers',
    });
    expect(result.decision).toBe('redacted');
    expect(result.redactedFields).toEqual(['customer_name']);
  });
});
