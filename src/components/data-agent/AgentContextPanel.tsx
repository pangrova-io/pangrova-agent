import { Check, Database, KeyRound, ShieldCheck, Sparkles, X } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { demoCatalogs } from '../../data/mockData';
import { cx } from '../../lib/utils';
import type { DataAgentContext, DataAgentPreferences } from '../../types';
import { Badge } from '../ui/Badge';
import { IconButton } from '../ui/Button';
import { Field } from '../ui/Field';
import { Toggle } from '../ui/Toggle';

export function AgentContextPanel({
  context,
  onChange,
  preferences,
  onPreferencesChange,
  onClose,
}: {
  context: DataAgentContext;
  onChange: (patch: Partial<DataAgentContext>) => void;
  preferences: DataAgentPreferences;
  onPreferencesChange: (patch: Partial<DataAgentPreferences>) => void;
  onClose: () => void;
}) {
  const { connections } = useApp();
  const catalog = demoCatalogs.find((item) => item.name === context.catalog) ?? demoCatalogs[0];
  const schema = catalog.schemas.find((item) => item.name === context.schema) ?? catalog.schemas[0];
  const allSelected = schema.tables.length > 0 && schema.tables.every((table) => context.tableNames.includes(table.name));

  const changeConnection = (connectionId: string) => {
    const connection = connections.find((item) => item.id === connectionId);
    if (!connection) return;
    const nextCatalog = demoCatalogs.find((item) => item.name === connection.defaultCatalog) ?? demoCatalogs[0];
    const nextSchema = nextCatalog.schemas.find((item) => item.name === connection.defaultSchema) ?? nextCatalog.schemas[0];
    onChange({
      connectionId,
      catalog: nextCatalog.name,
      schema: nextSchema.name,
      tableNames: nextSchema.tables.map((table) => table.name),
      sql: undefined,
      queryId: undefined,
      resultSummary: undefined,
    });
  };

  const changeCatalog = (catalogName: string) => {
    const nextCatalog = demoCatalogs.find((item) => item.name === catalogName) ?? demoCatalogs[0];
    const nextSchema = nextCatalog.schemas[0];
    onChange({ catalog: nextCatalog.name, schema: nextSchema.name, tableNames: nextSchema.tables.map((table) => table.name) });
  };

  const changeSchema = (schemaName: string) => {
    const nextSchema = catalog.schemas.find((item) => item.name === schemaName) ?? catalog.schemas[0];
    onChange({ schema: nextSchema.name, tableNames: nextSchema.tables.map((table) => table.name) });
  };

  const toggleTable = (tableName: string) => {
    onChange({
      tableNames: context.tableNames.includes(tableName)
        ? context.tableNames.filter((name) => name !== tableName)
        : [...context.tableNames, tableName],
    });
  };

  return (
    <aside className="agent-context-panel" aria-label="Data Agent context">
      <header className="agent-context-panel__header"><div><span className="eyebrow">Analysis scope</span><h2>Context</h2></div><IconButton icon={X} label="Close context panel" size="sm" onClick={onClose} /></header>
      <div className="agent-context-panel__body">
        <section>
          <div className="agent-context-section-title"><Database size={14} /><h3>Data source</h3></div>
          <Field label="Connection"><select className="select" value={context.connectionId} onChange={(event) => changeConnection(event.target.value)}>{connections.map((connection) => <option key={connection.id} value={connection.id}>{connection.name}</option>)}</select></Field>
          <div className="form-grid">
            <Field label="Catalog"><select className="select" value={context.catalog} onChange={(event) => changeCatalog(event.target.value)}>{demoCatalogs.map((item) => <option key={item.name}>{item.name}</option>)}</select></Field>
            <Field label="Schema"><select className="select" value={context.schema} onChange={(event) => changeSchema(event.target.value)}>{catalog.schemas.map((item) => <option key={item.name}>{item.name}</option>)}</select></Field>
          </div>
          <div className="context-tables">
            <div className="context-tables__header"><span>Visible tables</span><button type="button" onClick={() => onChange({ tableNames: allSelected ? [] : schema.tables.map((table) => table.name) })}>{allSelected ? 'Clear' : 'Select all'}</button></div>
            {schema.tables.map((table) => {
              const checked = context.tableNames.includes(table.name);
              return <label key={table.name} className={cx('context-table', checked && 'is-selected')}><input type="checkbox" checked={checked} onChange={() => toggleTable(table.name)} /><span className="context-table__check">{checked ? <Check size={11} /> : null}</span><span><strong>{table.name}</strong><small>{table.kind.toLowerCase()} · {table.columns.length} columns</small></span></label>;
            })}
          </div>
        </section>

        {context.sql ? (
          <section className="agent-attached-result">
            <div className="agent-context-section-title"><Sparkles size={14} /><h3>Attached result</h3></div>
            <code>{context.sql.replace(/\s+/g, ' ').slice(0, 150)}{context.sql.length > 150 ? '…' : ''}</code>
            {context.resultSummary ? <div><span>{context.resultSummary.rowsRead.toLocaleString()} read</span><span>{context.resultSummary.rowsRetained.toLocaleString()} retained</span></div> : null}
          </section>
        ) : null}

        <section>
          <div className="agent-context-section-title"><Sparkles size={14} /><h3>Analysis settings</h3></div>
          <Field label="Response style"><select className="select" value={preferences.responseStyle} onChange={(event) => onPreferencesChange({ responseStyle: event.target.value as DataAgentPreferences['responseStyle'] })}><option value="concise">Concise · key evidence first</option><option value="detailed">Detailed · include next steps</option></select></Field>
          <Field label="Row budget" hint="Generated SQL"><select className="select" value={preferences.rowLimit} onChange={(event) => onPreferencesChange({ rowLimit: Number(event.target.value) })}><option value={100}>100 rows</option><option value={500}>500 rows</option><option value={1000}>1,000 rows</option><option value={5000}>5,000 rows</option></select></Field>
          <div className="context-toggle-row"><div><strong>Include schema context</strong><small>Use visible columns during analysis.</small></div><Toggle checked={preferences.includeSchema} onChange={(value) => onPreferencesChange({ includeSchema: value })} label="Include schema context" /></div>
          <div className="context-toggle-row"><div><strong>Redact sensitive fields</strong><small>Mask configured field names.</small></div><Toggle checked={preferences.redactSensitive} onChange={(value) => onPreferencesChange({ redactSensitive: value })} label="Redact sensitive fields" /></div>
        </section>

        <section className="agent-runtime-card">
          <div><span className="agent-runtime-card__icon"><Sparkles size={16} /></span><div><strong>Local analysis runtime</strong><small>Deterministic demo provider</small></div><Badge tone="accent">Ready</Badge></div>
          <p>No model API key is stored in the browser. The provider boundary is ready for a backend-streamed model adapter.</p>
          <div><ShieldCheck size={13} /><span>Read-only tools</span><KeyRound size={13} /><span>No credentials</span></div>
        </section>
      </div>
    </aside>
  );
}
