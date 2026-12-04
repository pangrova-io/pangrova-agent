import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { finishDataAgentMessage, type DataAgentRunEnd } from '../lib/dataAgentMessage';
import { localDataAgentProvider } from '../lib/dataAgentRuntime';
import { makeId } from '../lib/utils';
import type {
  DataAgentBlock,
  DataAgentConversation,
  DataAgentMessage,
  DataAgentPreferences,
  DataAgentProvider,
} from '../types';

interface UseDataAgentRuntimeOptions {
  conversations: DataAgentConversation[];
  setConversations: Dispatch<SetStateAction<DataAgentConversation[]>>;
  preferences: DataAgentPreferences;
  provider?: DataAgentProvider;
}

export function useDataAgentRuntime({
  conversations,
  setConversations,
  preferences,
  provider = localDataAgentProvider,
}: UseDataAgentRuntimeOptions) {
  const conversationsRef = useRef(conversations);
  const cancelActiveRun = useRef<(() => void) | undefined>(undefined);
  const [runningConversationId, setRunningConversationId] = useState<string>();
  conversationsRef.current = conversations;

  const patchMessage = useCallback((conversationId: string, messageId: string, patch: (message: DataAgentMessage) => DataAgentMessage) => {
    setConversations((current) => current.map((conversation) => conversation.id === conversationId
      ? {
        ...conversation,
        updatedAt: new Date().toISOString(),
        messages: conversation.messages.map((message) => message.id === messageId ? patch(message) : message),
      }
      : conversation));
  }, [setConversations]);

  const appendText = useCallback((message: DataAgentMessage, delta: string): DataAgentMessage => {
    const blocks = [...message.blocks];
    const last = blocks[blocks.length - 1];
    if (last?.type === 'text') blocks[blocks.length - 1] = { ...last, content: `${last.content}${delta}` };
    else blocks.push({ type: 'text', content: delta } satisfies DataAgentBlock);
    return { ...message, blocks };
  }, []);

  const stop = useCallback(() => {
    cancelActiveRun.current?.();
  }, []);

  const run = useCallback(async (conversationId: string, rawPrompt: string, conversationOverride?: DataAgentConversation) => {
    const prompt = rawPrompt.trim();
    const conversation = conversationOverride ?? conversationsRef.current.find((item) => item.id === conversationId);
    if (!prompt || !conversation || cancelActiveRun.current) return;

    const createdAt = new Date().toISOString();
    const userMessage: DataAgentMessage = {
      id: makeId('agent-message'),
      role: 'user',
      createdAt,
      blocks: [{ type: 'text', content: prompt }],
      tools: [],
      status: 'complete',
    };
    const assistantMessage: DataAgentMessage = {
      id: makeId('agent-message'),
      role: 'assistant',
      createdAt,
      blocks: [],
      tools: [],
      status: 'streaming',
    };
    setConversations((current) => {
      const existing = current.find((item) => item.id === conversationId);
      const latest = existing ?? conversation;
      const updated: DataAgentConversation = {
        ...latest,
        title: latest.title === 'New analysis' ? prompt.slice(0, 52) : latest.title,
        updatedAt: createdAt,
        status: 'running',
        messages: [...latest.messages, userMessage, assistantMessage],
      };
      return existing
        ? current.map((item) => item.id === conversationId ? updated : item)
        : [...current, updated];
    });

    const controller = new AbortController();
    const finish = (end: DataAgentRunEnd) => {
      // A stopped provider can finish unwinding after the next run has started.
      if (cancelActiveRun.current !== cancel) return;
      cancelActiveRun.current = undefined;
      setRunningConversationId(undefined);
      setConversations((current) => current.map((item) => item.id === conversationId
        ? {
          ...item, status: 'idle', updatedAt: new Date().toISOString(),
          messages: item.messages.map((message) => message.id === assistantMessage.id
            ? finishDataAgentMessage(message, end) : message),
        }
        : item));
    };
    const cancel = () => {
      finish({ type: 'cancelled' });
      controller.abort();
    };
    cancelActiveRun.current = cancel;
    setRunningConversationId(conversationId);

    try {
      for await (const event of provider.stream({
        prompt,
        context: conversation.context,
        preferences,
        signal: controller.signal,
      })) {
        if (controller.signal.aborted) return;
        if (event.type === 'tool-start') {
          patchMessage(conversationId, assistantMessage.id, (message) => ({
            ...message,
            tools: [...message.tools, { id: event.id, name: event.name, detail: event.detail, status: 'running' }],
          }));
        }
        if (event.type === 'tool-complete') {
          patchMessage(conversationId, assistantMessage.id, (message) => ({
            ...message,
            tools: message.tools.map((tool) => tool.id === event.id
              ? { ...tool, detail: event.detail, durationMs: event.durationMs, status: event.status ?? 'complete' }
              : tool),
          }));
        }
        if (event.type === 'text-delta') {
          patchMessage(conversationId, assistantMessage.id, (message) => appendText(message, event.delta));
        }
        if (event.type === 'block') {
          patchMessage(conversationId, assistantMessage.id, (message) => ({ ...message, blocks: [...message.blocks, event.block] }));
        }
        if (event.type === 'done' || event.type === 'error') {
          finish(event);
          return;
        }
      }
      finish({ type: 'error', message: 'The analysis provider closed the stream before reporting completion.' });
    } catch (error) {
      if (controller.signal.aborted || (error instanceof DOMException && error.name === 'AbortError')) {
        finish({ type: 'cancelled' });
      } else {
        finish({ type: 'error', message: error instanceof Error ? error.message : 'The analysis runtime failed.' });
      }
    }
  }, [appendText, patchMessage, preferences, provider, setConversations]);

  useEffect(() => stop, [stop]);

  return { run, stop, runningConversationId };
}
