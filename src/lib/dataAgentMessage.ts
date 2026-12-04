import type { DataAgentMessage, DataAgentRuntimeEvent, DataAgentToolStep } from '../types';

export type DataAgentRunEnd = Extract<DataAgentRuntimeEvent, { type: 'done' | 'error' }> | { type: 'cancelled' };

function interruptRunningTools(tools: DataAgentToolStep[], detail: string): DataAgentToolStep[] {
  return tools.map((tool) => tool.status === 'running' ? { ...tool, status: 'error', detail } : tool);
}

export function finishDataAgentMessage(message: DataAgentMessage, end: DataAgentRunEnd): DataAgentMessage {
  switch (end.type) {
    case 'done':
      return {
        ...message, status: 'complete', latencyMs: end.latencyMs,
        tools: interruptRunningTools(message.tools, 'Provider ended before the tool finished'),
      };
    case 'cancelled':
      return {
        ...message, status: 'cancelled', blocks: [],
        tools: interruptRunningTools(message.tools, 'Analysis stopped'),
      };
    case 'error':
      return {
        ...message, status: 'error', blocks: [...message.blocks, { type: 'error', content: end.message }],
        tools: interruptRunningTools(message.tools, 'Analysis failed before the tool finished'),
      };
  }
}

const restartNotice = 'Analysis was interrupted by a restart. No partial answer was published.';

export function storedDataAgentMessage(message: DataAgentMessage): DataAgentMessage {
  if (message.status === 'streaming' || message.status === 'cancelled') {
    // Earlier snapshots included partial answer blocks alongside the restart notice.
    const restarted = message.status === 'streaming'
      || message.blocks.some((block) => block.type === 'text' && block.content === restartNotice);
    return {
      ...message,
      status: 'cancelled',
      blocks: restarted ? [{ type: 'text', content: restartNotice }] : [],
      tools: interruptRunningTools(message.tools, restarted ? 'Interrupted by restart' : 'Analysis stopped'),
    };
  }
  if (message.tools.some((tool) => tool.status === 'running')) {
    return { ...message, tools: interruptRunningTools(message.tools, 'Analysis ended before the tool finished') };
  }
  return message;
}
