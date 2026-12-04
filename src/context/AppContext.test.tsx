import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppProvider, useApp } from './AppContext';
import type { DataAgentConversation } from '../types';
import type { ReactNode } from 'react';

function wrapper({ children }: { children: ReactNode }) {
  return <AppProvider>{children}</AppProvider>;
}

describe('query supervisor demo semantics', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('moves through finishing and streaming into a shared finished result', () => {
    const { result } = renderHook(() => useApp(), { wrapper });
    act(() => result.current.runQuery('tab-events'));
    expect(result.current.activeTab?.state).toBe('submitting');
    act(() => vi.advanceTimersByTime(2100));
    expect(result.current.activeTab?.state).toBe('finishing');
    act(() => vi.advanceTimersByTime(1200));
    expect(result.current.activeTab?.state).toBe('finished');
    expect(result.current.activeTab?.resultOwner).toBe('shared');
    expect(result.current.activeTab?.result?.rows.length).toBeGreaterThan(0);
    expect(result.current.history[0].state).toBe('finished');
  });

  it('waits for drain after cancellation and does not publish a partial result', () => {
    const { result } = renderHook(() => useApp(), { wrapper });
    act(() => result.current.runQuery('tab-events'));
    act(() => vi.advanceTimersByTime(900));
    act(() => result.current.cancelQuery('tab-events'));
    expect(result.current.activeTab?.state).toBe('cancelling');
    act(() => vi.advanceTimersByTime(720));
    expect(result.current.activeTab?.state).toBe('cancelled');
    expect(result.current.activeTab?.result).toBeUndefined();
    expect(result.current.activeTab?.notice).toMatch(/drained/i);
  });

  it('recovers an unknown submission without resubmitting or restoring a cursor', () => {
    const { result } = renderHook(() => useApp(), { wrapper });
    act(() => result.current.simulateScenario('tab-events', 'timeout'));
    act(() => vi.advanceTimersByTime(850));
    expect(result.current.activeTab?.state).toBe('outcome-unknown');
    const queryId = result.current.activeTab?.queryId;
    act(() => result.current.recoverQuery('tab-events'));
    act(() => vi.advanceTimersByTime(900));
    expect(result.current.activeTab?.state).toBe('finished');
    expect(result.current.activeTab?.queryId).toBe(queryId);
    expect(result.current.activeTab?.result).toBeUndefined();
    expect(result.current.activeTab?.notice).toMatch(/not being resubmitted|not restored/i);
  });

  it('rejects write SQL before creating a query ID', () => {
    const { result } = renderHook(() => useApp(), { wrapper });
    act(() => result.current.updateTab('tab-events', { sql: 'DELETE FROM iceberg.analytics.events;' }));
    act(() => result.current.runQuery('tab-events'));
    expect(result.current.activeTab?.state).toBe('failed');
    expect(result.current.activeTab?.queryId).toBeUndefined();
    expect(result.current.activeTab?.error).toMatch(/read-only/i);
  });

  it('opens Data Agent with an explicit analysis context', () => {
    const { result } = renderHook(() => useApp(), { wrapper });
    act(() => result.current.askDataAgent('Explain this result', {
      connectionId: 'conn-local',
      catalog: 'iceberg',
      schema: 'analytics',
      tableNames: ['events'],
      sql: 'SELECT * FROM iceberg.analytics.events LIMIT 10;',
    }));
    expect(result.current.page).toBe('data-agent');
    expect(result.current.dataAgentLaunch?.prompt).toBe('Explain this result');
    expect(result.current.dataAgentLaunch?.context?.tableNames).toEqual(['events']);
    act(() => result.current.clearDataAgentLaunch());
    expect(result.current.dataAgentLaunch).toBeUndefined();
  });
});

describe('Data Agent transcript recovery', () => {
  const storageKey = 'pangrova.data-agent-conversations.v1';
  const context = { connectionId: 'conn-local', catalog: 'iceberg', schema: 'analytics', tableNames: [] };
  const interrupted: DataAgentConversation = {
    id: 'analysis', title: 'Analysis', status: 'running', createdAt: 'start', updatedAt: 'start', context,
    messages: [{
      id: 'answer', role: 'assistant', status: 'streaming', createdAt: 'start',
      blocks: [{ type: 'sql', content: 'SELECT 1' }],
      tools: [{ id: 'lookup', name: 'schema.lookup', detail: 'Looking up schema', status: 'running' }],
    }],
  };

  it('persists a restart notice without publishing incomplete answer blocks', () => {
    const { result } = renderHook(() => useApp(), { wrapper });
    act(() => result.current.setDataAgentConversations([interrupted]));
    const [saved] = JSON.parse(localStorage.getItem(storageKey)!) as DataAgentConversation[];
    expect(saved).toMatchObject({ status: 'idle', messages: [{
      status: 'cancelled', blocks: [{ type: 'text', content: expect.stringMatching(/restart/) }],
      tools: [{ status: 'error', detail: 'Interrupted by restart' }],
    }] });
    expect(result.current.dataAgentConversations[0].messages[0].status).toBe('streaming');
  });

  it('recovers previously stored cancelled answers and stale running tools', () => {
    const prior = interrupted.messages[0];
    const completed = { ...prior, status: 'complete', id: 'complete', blocks: [{ type: 'text', content: 'Complete answer' }] };
    localStorage.setItem(storageKey, JSON.stringify([{
      ...interrupted, status: 'idle', messages: [{ ...prior, status: 'cancelled' }, completed],
    }]));
    const { result } = renderHook(() => useApp(), { wrapper });
    expect(result.current.dataAgentConversations[0].messages).toMatchObject([
      { status: 'cancelled', blocks: [], tools: [{ status: 'error' }] },
      { status: 'complete', blocks: [{ type: 'text', content: 'Complete answer' }], tools: [{ status: 'error' }] },
    ]);
  });
});
