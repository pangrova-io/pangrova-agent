import { act, renderHook } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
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
  });
});
