import { describe, expect, it } from 'vitest';
import { dashboardFile, parseDashboardFile, toCsv, toJsonl } from './utils';
import { initialDashboards } from '../data/mockData';

describe('export formatting', () => {
  const columns = [
    { name: 'formula', type: 'STRING' },
    { name: 'message', type: 'STRING' },
  ];

  it('protects CSV cells that can be interpreted as formulas', () => {
    const csv = toCsv([{ formula: '=1+1', message: 'a "quoted" value' }], columns);
    expect(csv).toContain(`"'=1+1"`);
    expect(csv).toContain(`"a ""quoted"" value"`);
  });

  it('can disable formula protection explicitly', () => {
    const csv = toCsv([{ formula: '+SUM(A1:A2)', message: 'plain' }], columns, false);
    expect(csv).toContain('"+SUM(A1:A2)"');
  });

  it('writes one typed JSON object per line', () => {
    expect(toJsonl([{ id: 1, active: true }, { id: 2, active: false }])).toBe('{"id":1,"active":true}\n{"id":2,"active":false}');
  });
});

describe('dashboard files', () => {
  it('exports deterministic definitions without runtime timestamps', () => {
    const content = dashboardFile(initialDashboards[0]);
    expect(content).not.toContain('updatedAt');
    expect(content).not.toContain('"data"');
    expect(content).not.toContain('keychain');
    const parsed = parseDashboardFile(content);
    expect(parsed.name).toBe('Commerce overview');
    expect(parsed.widgets).toHaveLength(initialDashboards[0].widgets.length);
  });

  it('rejects unsupported schema versions', () => {
    expect(() => parseDashboardFile(JSON.stringify({ schemaVersion: 2, name: 'Bad', widgets: [] }))).toThrow(/unsupported/i);
  });
});
