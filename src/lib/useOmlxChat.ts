import { useState, useCallback, useRef } from 'react';
import { chat, type OmlxMessage, type ChatTool } from './omlx';
import { executeTool, type ToolExecutor } from './tools';

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  toolCalls?: Array<{
    id: string;
    name: string;
    arguments: Record<string, unknown>;
    result?: unknown;
  }>;
}

export interface UseOmlxChatReturn {
  messages: ChatMessage[];
  input: string;
  setInput: (value: string) => void;
  submit: () => Promise<void>;
  isPending: boolean;
  startNewThread: () => void;
}

function parseToolCallArguments(
  args: string | Record<string, unknown>
): Record<string, unknown> {
  if (typeof args === 'string') {
    try {
      return JSON.parse(args) as Record<string, unknown>;
    } catch {
      return {};
    }
  }
  if (typeof args === 'object' && args !== null) {
    return args;
  }
  return {};
}

function appendAssistantTurn(
  messages: OmlxMessage[],
  content: string,
  toolCalls: Array<{ id: string; name: string; arguments: Record<string, unknown>; result: unknown }>
): void {
  messages.push({
    role: 'assistant',
    content: content || null,
    tool_calls: toolCalls.map((tc) => ({
      id: tc.id,
      type: 'function' as const,
      function: {
        name: tc.name,
        arguments: JSON.stringify(tc.arguments),
      },
    })),
  });

  for (const tc of toolCalls) {
    messages.push({
      role: 'tool',
      tool_call_id: tc.id,
      content: JSON.stringify(tc.result),
    });
  }
}

function buildApiMessages(
  systemPrompt: string,
  history: ChatMessage[],
  excludeAssistantId?: string
): OmlxMessage[] {
  const apiMessages: OmlxMessage[] = [{ role: 'system', content: systemPrompt }];

  for (const msg of history) {
    if (msg.role === 'system') continue;

    if (msg.role === 'user') {
      apiMessages.push({ role: 'user', content: msg.content });
      continue;
    }

    if (msg.id === excludeAssistantId) continue;

    if (msg.toolCalls && msg.toolCalls.length > 0) {
      const completed = msg.toolCalls.every((tc) => tc.result !== undefined);
      if (completed) {
        apiMessages.push({
          role: 'assistant',
          content: msg.content || null,
          tool_calls: msg.toolCalls.map((tc) => ({
            id: tc.id,
            type: 'function' as const,
            function: {
              name: tc.name,
              arguments: JSON.stringify(tc.arguments),
            },
          })),
        });
        for (const tc of msg.toolCalls) {
          apiMessages.push({
            role: 'tool',
            tool_call_id: tc.id,
            content: JSON.stringify(tc.result),
          });
        }
        continue;
      }
    }

    apiMessages.push({ role: 'assistant', content: msg.content });
  }

  return apiMessages;
}

export function useOmlxChat(
  systemPrompt: string,
  tools: ChatTool[],
  toolExecutor: ToolExecutor
): UseOmlxChatReturn {
  const [messages, setMessages] = useState<ChatMessage[]>(() => [
    {
      id: 'system-0',
      role: 'system',
      content: systemPrompt,
    },
  ]);
  const [input, setInput] = useState('');
  const [isPending, setIsPending] = useState(false);
  const abortControllerRef = useRef<AbortController | null>(null);

  const startNewThread = useCallback(() => {
    setMessages([
      {
        id: 'system-0',
        role: 'system',
        content: systemPrompt,
      },
    ]);
    setInput('');
    setIsPending(false);
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
  }, [systemPrompt]);

  const submit = useCallback(
    async () => {
      const userMessage = input.trim();
      if (!userMessage || isPending) return;

      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
      }
      abortControllerRef.current = new AbortController();

      const userMsg: ChatMessage = {
        id: `user-${Date.now()}`,
        role: 'user',
        content: userMessage,
      };
      setMessages((prev) => [...prev, userMsg]);
      setInput('');
      setIsPending(true);

      const assistantMsgId = `assistant-${Date.now()}`;

      try {
        const currentMessages = [...messages, userMsg];

        setMessages((prev) => [
          ...prev,
          {
            id: assistantMsgId,
            role: 'assistant',
            content: '',
            toolCalls: [],
          },
        ]);

        const apiTools = tools.length > 0 ? tools : undefined;
        let apiMessages = buildApiMessages(systemPrompt, currentMessages, assistantMsgId);

        const MAX_TOOL_ITERATIONS = 10;
        const allToolCalls: ChatMessage['toolCalls'] = [];
        const iterationTurns: Array<{
          content: string;
          results: Array<{ id: string; name: string; arguments: Record<string, unknown>; result: unknown }>;
        }> = [];
        let finalContent = '';
        let currentResponse = await chat(apiMessages, apiTools);

        if (abortControllerRef.current?.signal.aborted) {
          setIsPending(false);
          abortControllerRef.current = null;
          return;
        }

        for (let iteration = 0; iteration < MAX_TOOL_ITERATIONS; iteration++) {
          const iterationContent = (currentResponse.message.content || '').trimStart();
          const rawToolCalls = currentResponse.message.tool_calls ?? [];

          if (rawToolCalls.length === 0) {
            finalContent = iterationContent;
            break;
          }

          const newToolCalls = rawToolCalls.map((toolCall) => ({
            id: toolCall.id,
            name: toolCall.function.name,
            arguments: parseToolCallArguments(toolCall.function.arguments),
          }));

          setMessages((prev) =>
            prev.map((msg) =>
              msg.id === assistantMsgId
                ? {
                    ...msg,
                    toolCalls: [
                      ...(allToolCalls ?? []),
                      ...newToolCalls.map((tc) => ({ ...tc, result: undefined })),
                    ],
                  }
                : msg
            )
          );

          const iterationResults: Array<{
            id: string;
            name: string;
            arguments: Record<string, unknown>;
            result: unknown;
          }> = [];

          for (const toolCall of newToolCalls) {
            try {
              const result = await executeTool(toolCall.name, toolCall.arguments, toolExecutor);
              iterationResults.push({ ...toolCall, result });
            } catch (error) {
              iterationResults.push({
                ...toolCall,
                result: { error: error instanceof Error ? error.message : 'Unknown error' },
              });
            }
          }

          allToolCalls.push(...iterationResults);

          setMessages((prev) =>
            prev.map((msg) =>
              msg.id === assistantMsgId
                ? { ...msg, content: iterationContent, toolCalls: allToolCalls }
                : msg
            )
          );

          iterationTurns.push({ content: iterationContent, results: iterationResults });

          if (abortControllerRef.current?.signal.aborted) {
            setIsPending(false);
            abortControllerRef.current = null;
            return;
          }

          // Continue with proper OpenAI-format assistant + tool messages
          apiMessages = buildApiMessages(systemPrompt, currentMessages, assistantMsgId);
          for (const turn of iterationTurns) {
            appendAssistantTurn(apiMessages, turn.content, turn.results);
          }

          currentResponse = await chat(apiMessages, apiTools);

          if (abortControllerRef.current?.signal.aborted) {
            setIsPending(false);
            abortControllerRef.current = null;
            return;
          }
        }

        setMessages((prev) =>
          prev.map((msg) =>
            msg.id === assistantMsgId
              ? { ...msg, content: finalContent, toolCalls: allToolCalls }
              : msg
          )
        );

        setIsPending(false);
        abortControllerRef.current = null;
      } catch (error) {
        console.error('Chat error:', error);
        setIsPending(false);
        abortControllerRef.current = null;

        setMessages((prev) => [
          ...prev.filter((msg) => msg.id !== assistantMsgId),
          {
            id: `error-${Date.now()}`,
            role: 'assistant',
            content: `Error: ${error instanceof Error ? error.message : 'Unknown error occurred'}`,
          },
        ]);
      }
    },
    [input, isPending, messages, systemPrompt, tools, toolExecutor]
  );

  return {
    messages,
    input,
    setInput,
    submit,
    isPending,
    startNewThread,
  };
}
