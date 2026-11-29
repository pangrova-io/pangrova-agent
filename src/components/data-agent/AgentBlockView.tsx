import {
  AlertTriangle,
  ArrowUpRight,
  Check,
  Copy,
  Lightbulb,
  Play,
  TrendingDown,
  TrendingUp,
  XCircle,
} from 'lucide-react';
import { useState, useId } from 'react';
import { cx } from '../../lib/utils';
import type { DataAgentBlock } from '../../types';
import { Badge } from '../ui/Badge';
import { Button, IconButton } from '../ui/Button';

function AgentChart({ block }: { block: Extract<DataAgentBlock, { type: 'chart' }> }) {
  const gradientId = useId().replace(/:/g, '');
  const max = Math.max(...block.values, 1);
  const min = Math.min(...block.values, 0);
  const range = Math.max(1, max - min);
  const points = block.values.map((value, index) => `${(index / Math.max(1, block.values.length - 1)) * 600},${160 - ((value - min) / range) * 130}`).join(' ');
  return (
    <section className="agent-chart-card">
      <header><div><span className="eyebrow">Analysis result</span><h4>{block.title}</h4></div><Badge tone="neutral">{block.unit ?? 'value'}</Badge></header>
      {block.kind === 'line' ? (
        <>
          <svg viewBox="0 0 600 190" role="img" aria-label={block.title}>
            <defs><linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="var(--accent)" stopOpacity=".22" /><stop offset="100%" stopColor="var(--accent)" stopOpacity="0" /></linearGradient></defs>
            {[30, 75, 120, 165].map((y) => <line key={y} x1="0" x2="600" y1={y} y2={y} className="chart-grid" />)}
            <polygon points={`0,170 ${points} 600,170`} fill={`url(#${gradientId})`} />
            <polyline points={points} className="chart-line" />
            {block.values.map((value, index) => <circle key={index} cx={(index / Math.max(1, block.values.length - 1)) * 600} cy={160 - ((value - min) / range) * 130} r="3.5" className="chart-point" />)}
          </svg>
          <div className="chart-labels">{block.labels.map((label, index) => <span key={`${label}-${index}`}>{label}</span>)}</div>
        </>
      ) : (
        <div className="agent-bar-chart">
          {block.values.map((value, index) => (
            <div key={index} className="agent-bar-item">
              <span>{value}{block.unit}</span>
              <div><i style={{ height: `${Math.max(8, (value / max) * 100)}%` }} /></div>
              <small>{block.labels[index]}</small>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

export function AgentBlockView({ block, onRunSql }: { block: DataAgentBlock; onRunSql: (sql: string) => void }) {
  const [copied, setCopied] = useState(false);

  const copySql = async (sql: string) => {
    try {
      await navigator.clipboard.writeText(sql);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  };

  if (block.type === 'text') {
    return <div className="agent-text">{block.content.split('\n').filter(Boolean).map((paragraph, index) => <p key={index}>{paragraph}</p>)}</div>;
  }

  if (block.type === 'sql') {
    return (
      <section className="agent-sql-card">
        <header><div><span className="agent-sql-card__icon">SQL</span><strong>{block.label ?? 'Generated query'}</strong></div><div><IconButton icon={copied ? Check : Copy} label="Copy SQL" size="sm" onClick={() => copySql(block.content)} /><Button size="sm" variant="primary" icon={Play} onClick={() => onRunSql(block.content)}>Run in Workbench</Button></div></header>
        <pre>{block.content}</pre>
        <footer><span>Read-only candidate</span><span>Review before execution</span></footer>
      </section>
    );
  }

  if (block.type === 'metrics') {
    return (
      <div className="agent-metrics">
        {block.items.map((item) => {
          const TrendIcon = item.trend === 'down' ? TrendingDown : TrendingUp;
          return (
            <div key={item.label} className="agent-metric">
              <span>{item.label}</span>
              <strong>{item.value}</strong>
              <div>{item.delta ? <Badge tone={item.trend === 'down' ? 'warning' : 'success'}><TrendIcon size={11} />{item.delta}</Badge> : null}{item.caption ? <small>{item.caption}</small> : null}</div>
            </div>
          );
        })}
      </div>
    );
  }

  if (block.type === 'chart') return <AgentChart block={block} />;

  if (block.type === 'insight') {
    const Icon = block.tone === 'positive' ? Lightbulb : block.tone === 'warning' ? AlertTriangle : ArrowUpRight;
    return (
      <div className={cx('agent-insight', `is-${block.tone}`)}>
        <span className="agent-insight__icon"><Icon size={17} /></span>
        <div><strong>{block.title}</strong><p>{block.content}</p></div>
      </div>
    );
  }

  if (block.type === 'citations') {
    return (
      <div className="agent-citations">
        <span className="eyebrow">Evidence</span>
        {block.sources.map((source) => <div key={source.label}><span className="agent-citations__marker" /><div><strong>{source.label}</strong><small>{source.detail}</small></div></div>)}
      </div>
    );
  }

  return <div className="agent-error"><XCircle size={17} /><span>{block.content}</span></div>;
}
