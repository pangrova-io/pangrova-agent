import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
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
  const activeRun = useRef<{ conversationId: string; controller: AbortController } | undefined>(undefined);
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
    activeRun.current?.controller.abort();
  }, []);

  const run = useCallback(async (conversationId: string, rawPrompt: string, conversationOverride?: DataAgentConversation) => {
    const prompt = rawPrompt.trim();
    const conversation = conversationOverride ?? conversationsRef.current.find((item) => item.id === conversationId);
    if (!prompt || !conversation || activeRun.current) return;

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
      const exists = current.some((item) => item.id === conversationId);
      const updated: DataAgentConversation = {
        ...conversation,
        title: conversation.title === 'New analysis' ? prompt.slice(0, 52) : conversation.title,
        updatedAt: createdAt,
        status: 'running',
        messages: [...conversation.messages, userMessage, assistantMessage],
      };
      return exists
        ? current.map((item) => item.id === conversationId ? updated : item)
        : [...current, updated];
    });

    const controller = new AbortController();
    activeRun.current = { conversationId, controller };
    setRunningConversationId(conversationId);

    try {
      for await (const event of provider.stream({
        prompt,
        context: conversation.context,
        preferences,
        signal: controller.signal,
      })) {
        if (controller.signal.aborted) break;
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
        if (event.type === 'done') {
          patchMessage(conversationId, assistantMessage.id, (message) => ({ ...message, status: 'complete', latencyMs: event.latencyMs }));
        }
        if (event.type === 'error') {
          patchMessage(conversationId, assistantMessage.id, (message) => ({
            ...message,
            status: 'error',
            blocks: [...message.blocks, { type: 'error', content: event.message }],
          }));
          break;
        }
      }
      if (controller.signal.aborted) {
        patchMessage(conversationId, assistantMessage.id, (message) => ({ ...message, status: 'cancelled' }));
      }
    } catch (error) {
      const aborted = controller.signal.aborted || (error instanceof DOMException && error.name === 'AbortError');
      patchMessage(conversationId, assistantMessage.id, (message) => aborted
        ? { ...message, status: 'cancelled' }
        : { ...message, status: 'error', blocks: [...message.blocks, { type: 'error', content: error instanceof Error ? error.message : 'The analysis runtime failed.' }] });
    } finally {
      if (activeRun.current?.controller === controller) activeRun.current = undefined;
      setRunningConversationId(undefined);
      setConversations((current) => current.map((conversation) => conversation.id === conversationId
        ? { ...conversation, status: 'idle', updatedAt: new Date().toISOString() }
        : conversation));
    }
  }, [appendText, patchMessage, preferences, provider, setConversations]);

  useEffect(() => () => activeRun.current?.controller.abort(), []);

  return { run, stop, runningConversationId };
}
