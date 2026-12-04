import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';

async function displayedRows(table) {
  return table.locator('tbody tr').evaluateAll((rows) =>
    rows.map((row) => Array.from(row.cells).slice(1).map((cell) => cell.textContent)),
  );
}

async function exportPreview(page, results, format, queryId) {
  await results.getByRole('button', { name: 'Export', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Export result' });
  await dialog.getByRole('button', { name: new RegExp('^' + format) }).click();

  const downloadPromise = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'Start export' }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe(`${queryId}.${format.toLowerCase()}`);
  const content = await readFile(await download.path(), 'utf8');
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  return content;
}

test('exports the retained query rows and restores only the receipt after reload', async ({ page }) => {
  await page.goto('/');
  const results = page.getByRole('region', { name: 'Query results' });
  const inspector = page.getByRole('complementary', { name: 'Query inspector' });
  await expect(results.getByRole('heading', { name: 'Ready to query' })).toBeVisible();
  await page.getByRole('button', { name: 'Run', exact: true }).click();

  await expect(results.getByRole('button', { name: 'Export', exact: true })).toBeEnabled({ timeout: 15_000 });
  const queryId = await inspector.getByText(/^demo_q_[a-z0-9]+$/).innerText();
  await expect(results.getByText('100 read', { exact: true })).toBeVisible();
  await expect(results.getByText('40 retained', { exact: true })).toBeVisible();

  const table = results.getByRole('table');
  const columns = ['event_name', 'country', 'event_count', 'revenue'];
  await expect(table.getByRole('columnheader')).toHaveCount(columns.length + 1);
  const firstPage = await displayedRows(table);
  await results.getByRole('button', { name: 'Next result page' }).click();
  await expect(results.getByText('Page 2 / 2', { exact: true })).toBeVisible();
  const rows = [...firstPage, ...await displayedRows(table)];
  expect(rows).toHaveLength(40);
  expect(rows[0]).toEqual(['page_view', 'United States', '1200', '4200']);

  const csv = await exportPreview(page, results, 'CSV', queryId);
  const expectedCsv = [columns, ...rows]
    .map((row) => row.map((cell) => '"' + cell.replaceAll('"', '""') + '"').join(','))
    .join('\n');
  expect(csv).toBe(expectedCsv);

  const jsonl = await exportPreview(page, results, 'JSONL', queryId);
  const records = jsonl.split('\n').map((line) => JSON.parse(line));
  expect(records).toEqual(rows.map(([event_name, country, count, revenue]) => ({
    event_name, country, event_count: Number(count), revenue: Number(revenue),
  })));

  await page.reload();
  await expect(inspector.getByText(queryId, { exact: true })).toBeVisible();
  await expect(inspector.getByText('No active cursor', { exact: true })).toBeVisible();
  await expect(results.getByRole('heading', { name: 'Result not available' })).toBeVisible();
  await expect(results.getByRole('button', { name: 'Export', exact: true })).toBeDisabled();
  await expect(results.getByRole('table')).toHaveCount(0);
});
