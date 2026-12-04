import { EditorView } from '@codemirror/view';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import App from '../App';

const profile = { host: '127.0.0.1', port: 5432, database: 'orders', user: 'reader' };
const preview = {
  columns: ['value', 'value', 'payload'],
  rows: [['9007199254740993', null, { base64: 'AP8=' }]],
  rowBytes: 61,
  truncated: true,
};

function deferred<T>() {
  let resolve!: (result: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

async function openWorkbench(invoke: (command: string, args?: Record<string, unknown>) => Promise<unknown>) {
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  vi.stubGlobal('__TAURI__', { core: { invoke } });
  const app = render(<App />);
  await screen.findByText('reader@127.0.0.1:5432/orders');
  const editor = EditorView.findFromDOM(screen.getByRole('textbox', { name: 'SQL editor' }));
  if (!editor) throw new Error('SQL editor did not mount');
  act(() => editor.dispatch({ changes: { from: 0, insert: 'SELECT 1' } }));
  return app;
}

afterEach(() => vi.unstubAllGlobals());

it('submits only on Run and preserves duplicate columns, exact integers, NULL, and binary data', async () => {
  const invoke = vi.fn(async (command: string) => {
    if (command === 'connection_profile') return profile;
    if (command === 'start_preview') return 41;
    if (command === 'finish_preview') return preview;
    throw new Error(command);
  });
  await openWorkbench(invoke);
  expect(invoke.mock.calls).toEqual([['connection_profile']]);
  fireEvent.click(screen.getByRole('button', { name: 'Run query' }));
  const result = within(await screen.findByRole('table', { name: 'Query result rows' }));
  expect(invoke).toHaveBeenCalledWith('start_preview', { sql: 'SELECT 1' });
  expect(invoke).toHaveBeenCalledWith('finish_preview', { runId: 41 });
  expect(result.getAllByRole('columnheader').map((node) => node.textContent)).toEqual(preview.columns);
  expect(result.getAllByRole('cell').map((node) => node.textContent)).toEqual(['9007199254740993', 'NULL', 'base64: AP8=']);
  expect(screen.getByText('Truncated preview')).toBeVisible();
});

it.each(['finish first', 'cancel first'])('waits for cancellation and host cleanup (%s)', async (order) => {
  const start = deferred<number>();
  const finish = deferred<typeof preview>();
  const cancel = deferred<void>();
  const invoke = vi.fn(async (command: string) => {
    if (command === 'connection_profile') return profile;
    if (command === 'start_preview') return start.promise;
    if (command === 'finish_preview') return finish.promise;
    if (command === 'cancel_preview') return cancel.promise;
    throw new Error(command);
  });
  await openWorkbench(invoke);
  const run = screen.getByRole('button', { name: 'Run query' });
  const status = screen.getByRole('status', { name: 'Query status' });
  fireEvent.click(run);
  fireEvent.click(screen.getByRole('button', { name: 'Cancel query' }));
  expect(status).toHaveAttribute('data-state', 'cancelling');

  await act(async () => start.resolve(17));
  expect(invoke).toHaveBeenCalledWith('cancel_preview', { runId: 17 });
  expect(invoke).toHaveBeenCalledWith('finish_preview', { runId: 17 });
  const cancelled = { code: 'cancelled', message: 'Query cancelled.' };
  await act(async () => { if (order === 'finish first') finish.reject(cancelled); else cancel.resolve(); });
  expect(run).toBeDisabled();
  expect(status).toHaveAttribute('data-state', 'cancelling');
  await act(async () => { if (order === 'finish first') cancel.resolve(); else finish.reject(cancelled); });
  expect(status).toHaveAttribute('data-state', 'cancelled');
  expect(run).toBeEnabled();
  expect(screen.queryByRole('table')).not.toBeInTheDocument();
});

it('cancels a pending start after unmount and consumes the completion', async () => {
  const start = deferred<number>();
  const invoke = vi.fn(async (command: string) => {
    if (command === 'connection_profile') return profile;
    if (command === 'start_preview') return start.promise;
    if (command === 'cancel_preview') return;
    if (command === 'finish_preview') throw new Error('Cancelled');
    throw new Error(command);
  });
  const app = await openWorkbench(invoke);
  fireEvent.click(screen.getByRole('button', { name: 'Run query' }));
  app.unmount();
  start.resolve(23);
  await waitFor(() => expect(invoke).toHaveBeenCalledWith('cancel_preview', { runId: 23 }));
  expect(invoke).toHaveBeenCalledWith('finish_preview', { runId: 23 });
});

it('displays a terminal command error and allows a new explicit Run', async () => {
  const invoke = vi.fn(async (command: string) => {
    if (command === 'connection_profile') return profile;
    if (command === 'start_preview') return 42;
    throw { code: 'queryFailed', message: 'Database rejected the query (SQLSTATE 42703).' };
  });
  await openWorkbench(invoke);
  fireEvent.click(screen.getByRole('button', { name: 'Run query' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('SQLSTATE 42703');
  expect(screen.getByRole('status', { name: 'Query status' })).toHaveAttribute('data-state', 'failed');
  expect(screen.getByRole('button', { name: 'Run query' })).toBeEnabled();
});

it.each(['accepted', 'unknownRun'])('keeps a completed result when a late cancellation is %s', async (reply) => {
  const finish = deferred<typeof preview>();
  const cancel = deferred<void>();
  const invoke = async (command: string) => {
    if (command === 'connection_profile') return profile;
    if (command === 'start_preview') return 43;
    if (command === 'finish_preview') return finish.promise;
    if (command === 'cancel_preview') return cancel.promise;
    throw new Error(command);
  };
  await openWorkbench(invoke);
  fireEvent.click(screen.getByRole('button', { name: 'Run query' }));
  fireEvent.click(screen.getByRole('button', { name: 'Cancel query' }));
  await act(async () => finish.resolve(preview));
  expect(screen.getByRole('button', { name: 'Run query' })).toBeDisabled();
  await act(async () => {
    if (reply === 'accepted') cancel.resolve();
    else cancel.reject({ code: reply, message: 'This query run is no longer available.' });
  });
  expect(screen.getByRole('status', { name: 'Query status' })).toHaveAttribute('data-state', 'finished');
  expect(screen.getByRole('table', { name: 'Query result rows' })).toBeVisible();
});

it('pages wide previews by cell count while retaining column and row order', async () => {
  const columns = Array.from({ length: 20 }, (_, i) => String(i));
  const rows = Array.from({ length: 51 }, (_, i) => columns.map((name) => `${i}-${name}`));
  const invoke = async (command: string) => {
    if (command === 'connection_profile') return profile;
    if (command === 'start_preview') return 44;
    return { columns, rows, truncated: false, rowBytes: 12960 };
  };
  await openWorkbench(invoke);
  fireEvent.click(screen.getByRole('button', { name: 'Run query' }));
  const table = await screen.findByRole('table', { name: 'Query result rows' });
  expect(table.querySelectorAll('tbody tr')).toHaveLength(50);
  fireEvent.click(screen.getByRole('button', { name: 'Next result page' }));
  expect(table.querySelectorAll('tbody tr')).toHaveLength(1);
  expect(table.querySelector('td')).toHaveTextContent('50-0');
  expect(screen.getByRole('button', { name: 'Next result page' })).toBeDisabled();
});
