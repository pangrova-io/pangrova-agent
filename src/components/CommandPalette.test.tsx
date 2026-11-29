import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { CommandPalette } from '../components/CommandPalette';
import { AppProvider, useApp } from '../context/AppContext';

beforeAll(() => {
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', {
    configurable: true,
    value: function showModal(this: HTMLDialogElement) { this.open = true; },
  });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', {
    configurable: true,
    value: function close(this: HTMLDialogElement) { this.open = false; },
  });
});

function ThemeProbe() {
  const { settings } = useApp();
  return <output data-testid="theme">{settings.theme}</output>;
}

describe('CommandPalette', () => {
  it('filters commands and executes the selected action', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(<AppProvider><CommandPalette open onClose={onClose} onManageConnections={vi.fn()} /><ThemeProbe /></AppProvider>);
    const input = screen.getByRole('combobox', { name: 'Search commands' });
    await user.type(input, 'theme');
    const command = screen.getByRole('option', { name: /Switch to light theme/ });
    await user.click(command);
    expect(onClose).toHaveBeenCalledOnce();
    expect(screen.getByTestId('theme')).toHaveTextContent('light');
  });

  it('supports keyboard selection', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(<AppProvider><CommandPalette open onClose={onClose} onManageConnections={vi.fn()} /><ThemeProbe /></AppProvider>);
    const input = screen.getByRole('combobox', { name: 'Search commands' });
    await user.type(input, 'theme');
    await user.keyboard('{ArrowDown}{Enter}');
    expect(onClose).toHaveBeenCalledOnce();
    expect(screen.getByTestId('theme')).toHaveTextContent('light');
  });
});
