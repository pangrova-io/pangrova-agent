import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { ToastViewport } from '../components/ui/ToastViewport';
import { AppProvider } from '../context/AppContext';
import { initialDashboards } from '../data/mockData';
import * as utils from '../lib/utils';
import type { Dashboard } from '../types';
import { DashboardsPage } from './DashboardsPage';

const storageKey = 'pangrova.dashboards.v1';
const original = initialDashboards[0];

beforeAll(() => {
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', {
    configurable: true,
    value: function (this: HTMLDialogElement) { this.open = true; },
  });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', {
    configurable: true,
    value: function (this: HTMLDialogElement) { this.open = false; },
  });
});

function renderPage() {
  return render(<AppProvider><DashboardsPage /><ToastViewport /></AppProvider>);
}

function savedDashboards(): Dashboard[] {
  return JSON.parse(localStorage.getItem(storageKey)!);
}

function exportFile(dashboard: Dashboard) {
  return new File([utils.dashboardFile(dashboard)], 'shared.dashboard.json', { type: 'application/json' });
}

async function renameSelectedDashboard(user: ReturnType<typeof userEvent.setup>, name: string) {
  await user.click(screen.getByRole('button', { name: 'Rename dashboard' }));
  const dialog = within(screen.getByRole('dialog', { name: 'Rename dashboard' }));
  const input = dialog.getByLabelText('Dashboard name');
  await user.clear(input);
  await user.type(input, name);
  await user.click(dialog.getByRole('button', { name: 'Save name' }));
}

describe('dashboard import identity', () => {
  it('opens the existing local dashboard when its earlier export is imported again', async () => {
    const user = userEvent.setup();
    const other = { ...original, id: 'another', name: 'Another dashboard' };
    localStorage.setItem(storageKey, JSON.stringify([original, other]));
    renderPage();

    const download = vi.spyOn(utils, 'downloadText').mockImplementation(() => {});
    await user.click(screen.getByRole('button', { name: 'Export JSON' }));
    expect(download).toHaveBeenCalledOnce();
    const [filename, content, mime] = download.mock.calls[0];
    download.mockRestore();
    const file = new File([content], filename, { type: mime });

    await renameSelectedDashboard(user, 'Locally renamed overview');
    const [local] = savedDashboards();
    await user.selectOptions(screen.getByLabelText('Select dashboard'), other.id);
    const input = screen.getByLabelText('Import dashboard file');
    await user.upload(input, file);
    await screen.findByText('Dashboard already exists');
    await user.upload(input, file);

    expect(screen.getAllByText('Dashboard already exists')).toHaveLength(2);
    expect(screen.getByRole('combobox', { name: 'Select dashboard' })).toHaveValue(local.id);
    expect(screen.getByRole('option', { name: local.name, selected: true })).toBeInTheDocument();
    expect(savedDashboards()).toEqual([local, other]);
  });

  it('keeps one dashboard per ID when file reads finish together', async () => {
    renderPage();
    const input = screen.getByLabelText('Import dashboard file');
    const sameName = { ...original, name: 'Shared dashboard' };
    const first = { ...sameName, id: 'first' };
    const second = { ...sameName, id: 'second' };
    const files = [first, { ...first, name: 'Conflicting name' }, second].map(exportFile);
    let finishReads!: () => void;
    const ready = new Promise<void>((resolve) => { finishReads = resolve; });
    for (const file of files) {
      const content = await file.text();
      file.text = async () => { await ready; return content; };
      fireEvent.change(input, { target: { files: [file] } });
    }
    await act(async () => { finishReads(); });
    await screen.findByText('Dashboard already exists');

    expect(screen.getAllByText('Dashboard imported')).toHaveLength(2);
    const saved = savedDashboards();
    expect(saved.filter((item) => item.id === first.id).map((item) => item.name)).toEqual([first.name]);
    expect(saved.filter((item) => item.id === second.id).map((item) => item.name)).toEqual([second.name]);
    expect(saved).toHaveLength(initialDashboards.length + 2);
  });

  it('preserves older colliding copies as independently editable dashboards across reloads', async () => {
    const user = userEvent.setup();
    const copy = { ...original, name: 'My previous import', widgets: [] };
    const reserved = { ...copy, id: original.id + '-copy-2', name: 'Independent dashboard' };
    localStorage.setItem(storageKey, JSON.stringify([original, copy, reserved]));
    const page = renderPage();

    const options = screen.getAllByRole<HTMLOptionElement>('option');
    const copyId = options[1].value;
    expect(new Set(options.map((item) => item.value)).size).toBe(3);
    expect(savedDashboards()).toEqual([original, { ...copy, id: copyId }, reserved]);

    await user.selectOptions(screen.getByLabelText('Select dashboard'), copyId);
    await renameSelectedDashboard(user, 'Edited copy');
    page.unmount();
    renderPage();

    expect(savedDashboards()).toEqual([original, { ...copy, id: copyId, name: 'Edited copy', updatedAt: expect.any(String) }, reserved]);
    expect(screen.getByRole('option', { name: 'Edited copy' })).toHaveValue(copyId);
  });
});
