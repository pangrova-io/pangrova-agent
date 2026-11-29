import {
  ChevronDown,
  ChevronRight,
  Database,
  Eye,
  Folder,
  KeyRound,
  LoaderCircle,
  RefreshCw,
  Search,
  Table2,
  View,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { useApp } from '../../context/AppContext';
import { demoCatalogs } from '../../data/mockData';
import { cx, formatNumber } from '../../lib/utils';
import type { TableMeta } from '../../types';
import { Badge } from '../ui/Badge';
import { IconButton } from '../ui/Button';

export function Explorer({ onPreview }: { onPreview: (sql: string) => void }) {
  const { activeTab, connections, notify } = useApp();
  const [expandedCatalogs, setExpandedCatalogs] = useState(() => new Set(['iceberg']));
  const [expandedSchemas, setExpandedSchemas] = useState(() => new Set(['iceberg/analytics']));
  const [expandedTables, setExpandedTables] = useState(() => new Set<string>());
  const [selectedTable, setSelectedTable] = useState('iceberg/analytics/events');
  const [filter, setFilter] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const connection = connections.find((item) => item.id === activeTab?.connectionId);

  const visibleCatalogs = useMemo(() => demoCatalogs.map((catalog) => ({
    ...catalog,
    schemas: catalog.schemas.map((schema) => ({
      ...schema,
      tables: schema.tables.filter((table) => table.name.toLowerCase().includes(filter.toLowerCase())),
    })).filter((schema) => !filter || schema.tables.length > 0),
  })).filter((catalog) => !filter || catalog.schemas.length > 0), [filter]);

  const toggle = (setter: React.Dispatch<React.SetStateAction<Set<string>>>, key: string) => {
    setter((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const refresh = () => {
    setRefreshing(true);
    window.setTimeout(() => {
      setRefreshing(false);
      notify({ type: 'success', title: 'Metadata refreshed', message: 'Visible objects were reloaded from the demo catalog.' });
    }, 650);
  };

  const preview = (table: TableMeta, catalog: string, schema: string) => {
    onPreview(`SELECT *\nFROM ${catalog}.${schema}.${table.name}\nLIMIT 100;`);
  };

  return (
    <aside className="explorer" aria-label="Object explorer">
      <header className="explorer__header">
        <div>
          <span className="eyebrow">Catalog</span>
          <h2>Explorer</h2>
        </div>
        <IconButton icon={RefreshCw} label="Refresh metadata" size="sm" loading={refreshing} onClick={refresh} />
      </header>
      <div className="explorer__search">
        <Search size={14} aria-hidden="true" />
        <input value={filter} onChange={(event) => setFilter(event.target.value)} placeholder="Filter loaded tables" aria-label="Filter loaded tables" />
        {filter ? <button type="button" onClick={() => setFilter('')}>Clear</button> : null}
      </div>
      <div className="explorer__context">
        <span className={cx('status-dot', `status-dot--${connection?.status ?? 'disconnected'}`)} aria-hidden="true" />
        <span>{connection?.name ?? 'No connection'}</span>
      </div>

      <div className="object-tree">
        {visibleCatalogs.map((catalog) => {
          const catalogOpen = expandedCatalogs.has(catalog.name) || Boolean(filter);
          return (
            <div key={catalog.name} className="tree-group">
              <button type="button" className="tree-row tree-row--catalog" onClick={() => toggle(setExpandedCatalogs, catalog.name)} aria-expanded={catalogOpen}>
                {catalogOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                <Database size={15} aria-hidden="true" />
                <strong>{catalog.name}</strong>
                <small>{catalog.schemas.length}</small>
              </button>
              {catalogOpen ? catalog.schemas.map((schema) => {
                const schemaKey = `${catalog.name}/${schema.name}`;
                const schemaOpen = expandedSchemas.has(schemaKey) || Boolean(filter);
                return (
                  <div key={schemaKey} className="tree-group tree-group--nested">
                    <button type="button" className="tree-row tree-row--schema" onClick={() => toggle(setExpandedSchemas, schemaKey)} aria-expanded={schemaOpen}>
                      {schemaOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                      <Folder size={14} aria-hidden="true" />
                      <span>{schema.name}</span>
                      <small>{schema.tables.length}</small>
                    </button>
                    {schemaOpen ? schema.tables.map((table) => {
                      const tableKey = `${catalog.name}/${schema.name}/${table.name}`;
                      const tableOpen = expandedTables.has(tableKey);
                      const selected = selectedTable === tableKey;
                      return (
                        <div key={tableKey} className="tree-group tree-group--table">
                          <div className={cx('tree-row tree-row--table', selected && 'is-selected')}>
                            <button type="button" className="tree-row__expand" onClick={() => toggle(setExpandedTables, tableKey)} aria-label={`${tableOpen ? 'Collapse' : 'Expand'} ${table.name}`} aria-expanded={tableOpen}>
                              {tableOpen ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
                            </button>
                            {table.kind === 'VIEW' ? <View size={14} aria-hidden="true" /> : <Table2 size={14} aria-hidden="true" />}
                            <button type="button" className="tree-row__name" onClick={() => setSelectedTable(tableKey)} onDoubleClick={() => preview(table, catalog.name, schema.name)} title={`${table.description} · Double-click to preview`}>
                              {table.name}
                            </button>
                            <button type="button" className="tree-row__preview" aria-label={`Preview ${table.name}`} title="Preview table" onClick={() => preview(table, catalog.name, schema.name)}>
                              <Eye size={13} />
                            </button>
                          </div>
                          {tableOpen ? (
                            <div className="table-columns">
                              {table.columns.map((column) => (
                                <div key={column.name} className="table-column" title={column.description}>
                                  <span>{column.name}</span>
                                  <small>{column.type}</small>
                                </div>
                              ))}
                              <div className="table-columns__footer">
                                {table.rowCount ? `${formatNumber(table.rowCount)} rows` : 'Metadata only'}
                              </div>
                            </div>
                          ) : null}
                        </div>
                      );
                    }) : null}
                  </div>
                );
              }) : null}
            </div>
          );
        })}
        {visibleCatalogs.length === 0 ? (
          <div className="tree-empty">
            <Search size={20} />
            <strong>No loaded tables</strong>
            <span>Try another filter.</span>
          </div>
        ) : null}
      </div>

      <div className="explorer__footer">
        <div><KeyRound size={13} /><span>Visible objects only</span></div>
        <Badge tone="success" dot>RBAC aware</Badge>
        {refreshing ? <LoaderCircle className="spin" size={13} /> : null}
      </div>
    </aside>
  );
}
