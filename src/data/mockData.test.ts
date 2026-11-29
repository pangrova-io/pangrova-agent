import { describe, expect, it } from 'vitest';
import { buildMockProfile, buildMockResult } from './mockData';

describe('mock query runtime', () => {
  it('retains at most 500 preview rows while reporting the full rows-read count', () => {
    const result = buildMockResult('SELECT * FROM iceberg.analytics.events;', 'demo_q_test');
    expect(result.rowsRead).toBe(1_284_930);
    expect(result.rows).toHaveLength(500);
    expect(result.truncated).toBe(true);
    expect(result.source).toBe('demo-flight');
  });

  it('honors an explicit small limit', () => {
    const result = buildMockResult('SELECT * FROM iceberg.analytics.customers LIMIT 25;', 'demo_q_test');
    expect(result.rowsRead).toBe(25);
    expect(result.rows).toHaveLength(25);
    expect(result.truncated).toBe(false);
  });

  it('returns metadata-shaped results for SHOW and DESCRIBE', () => {
    const show = buildMockResult('SHOW TABLES IN iceberg.analytics;', 'demo_q_show');
    expect(show.columns.map((column) => column.name)).toContain('table_name');
    const describe = buildMockResult('DESCRIBE iceberg.analytics.events;', 'demo_q_describe');
    expect(describe.columns.map((column) => column.name)).toContain('data_type');
    expect(describe.rows).toHaveLength(7);
  });

  it('builds a profile whose stage rows match the result', () => {
    const result = buildMockResult('SELECT * FROM iceberg.analytics.orders LIMIT 100;', 'demo_q_test');
    const profile = buildMockProfile(result, 3180);
    expect(profile.rowsRead).toBe(100);
    expect(profile.stages.find((stage) => stage.name === 'Scan')?.rows).toBe(100);
    expect(profile.stages.every((stage) => stage.durationMs >= 0)).toBe(true);
  });
});
