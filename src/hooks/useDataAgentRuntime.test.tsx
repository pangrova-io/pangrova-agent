import { act, renderHook } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { initialDataAgentPreferences } from '../data/mockData';
import { useDataAgentRuntime } from './useDataAgentRuntime';
import type { DataAgentConversation, DataAgentProvider } from '../types';

function initialConversation(): DataAgentConversation {
  return {
    id: 'conversation-1',
    title: 'New analysis',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    context: { connectionId: 'conn-local', catalog: 'iceberg', schema: 'analytics', tableNames: ['events'] },
    messages: [],
    status: 'idle',
  };
}

function useHarness(provider: DataAgentProvider) {
  const [conversations, setConversations] = useState<DataAgentConversation[]>([initialConversation()]);
  const runtime = useDataAgentRuntime({ conversations, setConversations, preferences: initialDataAgentPreferences, provider });
  return { conversations, runtime };
}

describe('useDataAgentRuntime', () => {
  it('persists streamed tools and structured answer blocks', async () => {
    const provider: DataAgentProvider = {
      id: 'test',
      label: 'Test',
      async *stream() {
        yield { type: 'tool-start', id: 'schema', name: 'schema.lookup', detail: 'Resolving schema' };
        yield { type: 'tool-complete', id: 'schema', detail: 'Schema resolved', durationMs: 12 };
        yield { type: 'text-delta', delta: 'Revenue is ' };
        yield { type: 'text-delta', delta: 'trending up.' };
        yield { type: 'block', block: { type: 'insight', tone: 'positive', title: 'Takeaway', content: 'Validate order value.' } };
        yield { type: 'done', latencyMs: 30 };
      },
    };
    const { result } = renderHook(() => useHarness(provider));
    await act(async () => {
      await result.current.runtime.run('conversation-1', 'Analyze revenue');
    });
    const conversation = result.current.conversations[0];
    expect(conversation.title).toBe('Analyze revenue');
    expect(conversation.status).toBe('idle');
    expect(conversation.messages).toHaveLength(2);
    expect(conversation.messages[1].status).toBe('complete');
    expect(conversation.messages[1].tools[0].status).toBe('complete');
    expect(conversation.messages[1].blocks.some((block) => block.type === 'insight')).toBe(true);
  });

  it('marks an interrupted analysis as cancelled without publishing a partial answer', async () => {
    const provider: DataAgentProvider = {
      id: 'slow-test',
      label: 'Slow test',
      async *stream({ signal }) {
        yield { type: 'tool-start', id: 'schema', name: 'schema.lookup', detail: 'Resolving schema' };
        await new Promise<void>((_, reject) => {
          const abort = () => reject(new DOMException('Aborted', 'AbortError'));
          if (signal.aborted) abort();
          else signal.addEventListener('abort', abort, { once: true });
        });
      },
    };
    const { result } = renderHook(() => useHarness(provider));
    await act(async () => {
      void result.current.runtime.run('conversation-1', 'Analyze revenue');
      await Promise.resolve();
    });
    expect(result.current.runtime.runningConversationId).toBe('conversation-1');
    await act(async () => {
      result.current.runtime.stop();
      await Promise.resolve();
    });
    expect(result.current.conversations[0].status).toBe('idle');
    expect(result.current.conversations[0].messages[1].status).toBe('cancelled');
    expect(result.current.conversations[0].messages[1].blocks).toHaveLength(0);
    expect(result.current.conversations[0].messages[1].tools[0]).toMatchObject({
      status: 'error', detail: 'Analysis stopped',
    });
  });

  it('closes the iterator at done and keeps the first terminal outcome', async () => {
    const closed = vi.fn();
    const readAfterDone = vi.fn();
    const provider: DataAgentProvider = {
      id: 'terminal', label: 'Terminal test',
      async *stream() {
        try {
          yield { type: 'tool-start', id: 'active', name: 'query.preview', detail: 'Previewing rows' };
          yield { type: 'text-delta', delta: 'Answer' };
          yield { type: 'done', latencyMs: 18 };
          readAfterDone();
          yield { type: 'error', message: 'Late event' };
        } finally {
          closed();
        }
      },
    };
    const { result } = renderHook(() => useHarness(provider));
    await act(() => result.current.runtime.run('conversation-1', 'Analyze revenue'));
    expect(closed).toHaveBeenCalledOnce();
    expect(readAfterDone).not.toHaveBeenCalled();
    expect(result.current.conversations[0].messages[1]).toMatchObject({
      status: 'complete', latencyMs: 18, blocks: [{ type: 'text', content: 'Answer' }],
      tools: [{ id: 'active', status: 'error' }],
    });
  });

  it.each(['eof', 'error-event', 'exception'] as const)('settles unfinished tools on %s', async (end) => {
    const provider: DataAgentProvider = {
      id: 'interrupted', label: 'Interrupted test',
      async *stream() {
        yield { type: 'tool-start', id: 'done', name: 'schema.lookup', detail: 'Looking up schema' };
        yield { type: 'tool-complete', id: 'done', detail: 'Resolved schema', durationMs: 7 };
        yield { type: 'tool-start', id: 'active', name: 'query.preview', detail: 'Previewing rows' };
        if (end === 'exception') throw new Error('Preview unavailable');
        if (end === 'error-event') yield { type: 'error', message: 'Preview unavailable' };
      },
    };
    const { result } = renderHook(() => useHarness(provider));
    await act(() => result.current.runtime.run('conversation-1', 'Analyze revenue'));
    expect(result.current.runtime.runningConversationId).toBeUndefined();
    expect(result.current.conversations[0].status).toBe('idle');
    expect(result.current.conversations[0].messages[1]).toMatchObject({
      status: 'error',
      blocks: [{ type: 'error', content: end === 'eof' ? expect.stringMatching(/before.*complet/i) : 'Preview unavailable' }],
      tools: [{ id: 'done', status: 'complete', durationMs: 7 }, { id: 'active', status: 'error' }],
    });
  });

  it('accepts a new run after stop while the previous provider is still draining', async () => {
    let releaseFirst!: () => void;
    let releaseSecond!: () => void;
    const firstPending = new Promise<void>((resolve) => { releaseFirst = resolve; });
    const secondPending = new Promise<void>((resolve) => { releaseSecond = resolve; });
    const provider: DataAgentProvider = {
      id: 'draining', label: 'Draining test',
      async *stream({ prompt }) {
        yield { type: 'text-delta', delta: prompt };
        await (prompt === 'first' ? firstPending : secondPending);
        yield { type: 'done', latencyMs: 7 };
      },
    };
    const { result } = renderHook(() => useHarness(provider));
    let first!: Promise<void>;
    let second!: Promise<void>;
    await act(async () => { first = result.current.runtime.run('conversation-1', 'first'); });
    await act(async () => {
      result.current.runtime.stop();
      second = result.current.runtime.run('conversation-1', 'second');
    });
    await act(async () => {
      releaseFirst();
      await first;
    });
    expect(result.current.runtime.runningConversationId).toBe('conversation-1');
    expect(result.current.conversations[0].messages[1]).toMatchObject({ status: 'cancelled', blocks: [] });
    expect(result.current.conversations[0].messages[3].status).toBe('streaming');
    await act(async () => {
      releaseSecond();
      await second;
    });
    expect(result.current.conversations[0].messages[3]).toMatchObject({
      status: 'complete', blocks: [{ type: 'text', content: 'second' }],
    });
  });
});
