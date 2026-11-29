import { Archive, Binary, Braces, CheckCircle2, Download, FileSpreadsheet, ShieldCheck, XCircle } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useApp } from '../../context/AppContext';
import { cx, downloadText, formatNumber, toCsv, toJsonl } from '../../lib/utils';
import type { QueryTab } from '../../types';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { Field } from '../ui/Field';
import { Modal } from '../ui/Modal';
import { Toggle } from '../ui/Toggle';

type ExportFormat = 'csv' | 'jsonl' | 'arrow' | 'parquet';

const formats: Array<{ id: ExportFormat; name: string; detail: string; icon: typeof FileSpreadsheet; available: boolean }> = [
  { id: 'csv', name: 'CSV', detail: 'Text-level · formula protected', icon: FileSpreadsheet, available: true },
  { id: 'jsonl', name: 'JSONL', detail: 'Typed rows · one object per line', icon: Braces, available: true },
  { id: 'arrow', name: 'Arrow IPC', detail: 'Native writer required', icon: Binary, available: false },
  { id: 'parquet', name: 'Parquet', detail: 'Native writer required', icon: Archive, available: false },
];

export function ExportDialog({ open, onClose, tab }: { open: boolean; onClose: () => void; tab: QueryTab }) {
  const { notify } = useApp();
  const [format, setFormat] = useState<ExportFormat>('csv');
  const [formulaProtection, setFormulaProtection] = useState(true);
  const [status, setStatus] = useState<'idle' | 'running' | 'complete' | 'cancelled'>('idle');
  const [progress, setProgress] = useState(0);
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => {
    if (open) {
      setFormat('csv');
      setFormulaProtection(true);
      setStatus('idle');
      setProgress(0);
    }
    return () => {
      if (timer.current) window.clearInterval(timer.current);
    };
  }, [open, tab.id]);

  const cancel = () => {
    if (timer.current) window.clearInterval(timer.current);
    timer.current = undefined;
    setStatus('cancelled');
    setProgress(0);
    notify({ type: 'info', title: 'Export cancelled', message: 'No partial file was published.' });
  };

  const start = () => {
    if (!tab.result || !formats.find((item) => item.id === format)?.available) return;
    if (timer.current) window.clearInterval(timer.current);
    setStatus('running');
    setProgress(0);
    let current = 0;
    timer.current = window.setInterval(() => {
      current += 10;
      setProgress(current);
      if (current < 100) return;
      window.clearInterval(timer.current);
      timer.current = undefined;
      if (tab.result) {
        const filename = `${tab.queryId ?? 'pangrova-result'}.${format}`;
        if (format === 'csv') downloadText(filename, toCsv(tab.result.rows, tab.result.columns, formulaProtection), 'text/csv');
        if (format === 'jsonl') downloadText(filename, toJsonl(tab.result.rows), 'application/x-ndjson');
      }
      setStatus('complete');
      notify({ type: 'success', title: 'Export complete', message: `${formatNumber(tab.result?.rowsRetained ?? 0)} retained rows downloaded.` });
    }, 110);
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Export result"
      description="The export reads from the same claimed result as the UI. It never opens a second cursor."
      size="md"
      footer={(
        <>
          <span className="modal__footer-note"><ShieldCheck size={14} /> Atomic publish · cancel-safe</span>
          <div className="modal__footer-actions">
            <Button onClick={onClose}>Close</Button>
            {status === 'running'
              ? <Button variant="danger" icon={XCircle} onClick={cancel}>Cancel export</Button>
              : <Button variant="primary" icon={Download} disabled={!tab.result || !formats.find((item) => item.id === format)?.available} onClick={start}>{status === 'complete' ? 'Export again' : 'Start export'}</Button>}
          </div>
        </>
      )}
    >
      <div className="export-dialog">
        <div className="export-dialog__formats">
          {formats.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                disabled={!item.available}
                className={cx('format-option', format === item.id && 'is-selected')}
                onClick={() => { setFormat(item.id); setStatus('idle'); setProgress(0); }}
              >
                <span className="format-option__icon"><Icon size={19} /></span>
                <span><strong>{item.name}</strong><small>{item.detail}</small></span>
                {!item.available ? <Badge tone="neutral">Demo</Badge> : null}
              </button>
            );
          })}
        </div>

        {format === 'csv' ? (
          <div className="export-option-row">
            <div><strong>CSV formula protection</strong><span>Prefix cells beginning with =, +, -, @, tab, or CR.</span></div>
            <Toggle checked={formulaProtection} onChange={setFormulaProtection} label="CSV formula protection" />
          </div>
        ) : null}

        <Field label="Destination" hint="Browser download">
          <div className="destination-path"><Download size={15} /><code>Downloads/{tab.queryId ?? 'pangrova-result'}.{format}</code></div>
        </Field>

        <div className="export-scope">
          <div><span>Rows read</span><strong>{formatNumber(tab.result?.rowsRead ?? 0)}</strong></div>
          <div><span>Rows in this demo export</span><strong>{formatNumber(tab.result?.rowsRetained ?? 0)}</strong></div>
          <div><span>Cursor owner</span><strong>Shared ResultOwner</strong></div>
        </div>
        <p className="export-demo-note">This web demo exports the retained preview only. The desktop client will stream the full Arrow/Parquet result without loading it all into memory.</p>

        {status !== 'idle' ? (
          <div className={cx('export-progress', status === 'cancelled' && 'is-cancelled')} aria-live="polite">
            <div className="export-progress__header">
              {status === 'complete' ? <CheckCircle2 size={16} /> : status === 'cancelled' ? <XCircle size={16} /> : <Download size={16} />}
              <strong>{status === 'complete' ? 'Export published' : status === 'cancelled' ? 'Export cancelled' : 'Writing temporary file'}</strong>
              <span>{progress}%</span>
            </div>
            <div className="progress-track"><span style={{ width: `${progress}%` }} /></div>
          </div>
        ) : null}
      </div>
    </Modal>
  );
}
