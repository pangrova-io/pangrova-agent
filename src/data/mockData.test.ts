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

  it.each([
    'SHOW TABLES IN iceberg.analytics;',
    'DESCRIBE iceberg.analytics.events;',
    'SELECT * FROM iceberg.analytics.events;',
    'SELECT * FROM system.information_schema.tables;',
    'SELECT country, COUNT(*) FROM iceberg.analytics.events GROUP BY country LIMIT 25;',
  ])('limits the retained rows independently of the SQL for %s', (sql) => {
    const uncapped = buildMockResult(sql, 'original');
    const preview = buildMockResult(sql, 'budgeted', 2);
    expect(preview.rows).toHaveLength(2);
    expect(preview.rowsRetained).toBe(preview.rows.length);
    expect(preview.rowsRead).toBe(uncapped.rowsRead);
    expect(preview.truncated).toBe(true);
  });

  it('honors smaller SQL limits and the default 500-row preview ceiling', () => {
    expect(buildMockResult('SELECT * FROM iceberg.analytics.events LIMIT 3;', 'small', 100).rows).toHaveLength(3);
    expect(buildMockResult('SELECT * FROM iceberg.analytics.events LIMIT 5000;', 'large', 5000).rows).toHaveLength(500);
  });

  it('can retain zero rows for scalar aggregates', () => {
    const sql = 'SELECT COUNT(*) FROM iceberg.analytics.events;';
    const result = buildMockResult(sql, 'count', 0);
    expect(result.rowsRead).toBe(buildMockResult(sql, 'default').rowsRead);
    expect(result.rows).toHaveLength(0);
    expect(result.rowsRetained).toBe(0);
    expect(result.truncated).toBe(true);
  });

  it('builds a profile whose stage rows match the result', () => {
    const result = buildMockResult('SELECT * FROM iceberg.analytics.orders LIMIT 100;', 'demo_q_test');
    const profile = buildMockProfile(result, 3180);
    expect(profile.rowsRead).toBe(100);
    expect(profile.stages.find((stage) => stage.name === 'Scan')?.rows).toBe(100);
    expect(profile.stages.every((stage) => stage.durationMs >= 0)).toBe(true);
  });
});
