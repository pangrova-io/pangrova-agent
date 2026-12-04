import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { AppProvider } from '../context/AppContext';
import { DataAgentPage } from './DataAgentPage';

afterEach(() => vi.unstubAllGlobals());

it('stops a streamed answer and reports the completed steps in its tool trace', async () => {
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  render(<AppProvider><DataAgentPage /></AppProvider>);
  fireEvent.change(screen.getByRole('textbox', { name: 'Message Data Agent' }), {
    target: { value: 'Show revenue trend' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Send message' }));

  const partialAnswer = /^Revenue is trending upward/;
  await screen.findByText(partialAnswer, { selector: 'p' }, { timeout: 4000 });
  expect(screen.getByText('analysis.synthesize')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Stop' }));

  expect(await screen.findByText('Stopped locally. No partial answer was published.')).toBeVisible();
  expect(screen.queryByText(partialAnswer, { selector: 'p' })).not.toBeInTheDocument();
  expect(screen.getByText('4 of 5 tools completed')).toBeVisible();
  expect(screen.getByText('analysis.synthesize').parentElement).toHaveTextContent(/stopped/i);
  expect(screen.getByRole('button', { name: 'Send message' })).toBeInTheDocument();
});
