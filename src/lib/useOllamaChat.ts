import { useState, useCallback, useRef } from 'react';
import { chat, type LmStudioMessage as OllamaMessage, type OllamaTool } from './lmStudio';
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

export interface UseOllamaChatReturn {
  messages: ChatMessage[];
  input: string;
  setInput: (value: string) => void;
  submit: () => Promise<void>;
  isPending: boolean;
  startNewThread: () => void;
}

export function useOllamaChat(
  systemPrompt: string,
  tools: OllamaTool[],
  toolExecutor: ToolExecutor
): UseOllamaChatReturn {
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

      // Abort any ongoing request
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
      }
      abortControllerRef.current = new AbortController();

      // Add user message
      const userMsg: ChatMessage = {
        id: `user-${Date.now()}`,
        role: 'user',
        content: userMessage,
      };
      setMessages((prev) => [...prev, userMsg]);
      setInput('');
      setIsPending(true);

      try {
        // Get the latest messages including the user message we just added
        // We need to build the message history properly with tool results interleaved
        const currentMessages = [...messages, userMsg];

        // Build Ollama messages in the correct order: system, then interleaved user/assistant/tool messages
        const ollamaMessages: OllamaMessage[] = [];

        // Add system message first
        ollamaMessages.push({ role: 'system', content: systemPrompt });

        // Add conversation messages in order, interleaving tool results after assistant messages
        for (const msg of currentMessages) {
          if (msg.role === 'system') {
            // Skip system messages (already added)
            continue;
          } else if (msg.role === 'user') {
            ollamaMessages.push({ role: 'user', content: msg.content });
          } else if (msg.role === 'assistant') {
            ollamaMessages.push({ role: 'assistant', content: msg.content });

            // Add tool results right after the assistant message that made the tool calls
            if (msg.toolCalls && msg.toolCalls.length > 0) {
              for (const toolCall of msg.toolCalls) {
                if (toolCall.result !== undefined) {
                  ollamaMessages.push({
                    role: 'tool',
                    name: toolCall.name,
                    content: JSON.stringify(toolCall.result),
                  });
                }
              }
            }
          }
        }

        console.info('[Message History] Building request with messages:', ollamaMessages.map(m => ({
          role: m.role,
          content: typeof m.content === 'string' ? m.content.substring(0, 100) + '...' : m.content,
          name: m.name
        })));

        // Create assistant message placeholder
        const assistantMsgId = `assistant-${Date.now()}`;

        setMessages((prev) => [
          ...prev,
          {
            id: assistantMsgId,
            role: 'assistant',
            content: '',
            toolCalls: [],
          },
        ]);

        // Make non-streaming request - always include tools if available
        console.info('[Ollama Request] Sending request with', ollamaMessages.length, 'messages and', tools.length, 'tools');
        if (tools.length > 0) {
          console.info('[Ollama Request] Tools available:', tools.map(t => t.function.name));
        }

        if (abortControllerRef.current?.signal.aborted) {
          setIsPending(false);
          abortControllerRef.current = null;
          return;
        }

        const response = await chat(ollamaMessages, tools.length > 0 ? tools : undefined);

        if (abortControllerRef.current?.signal.aborted) {
          setIsPending(false);
          abortControllerRef.current = null;
          return;
        }

        // Tool call loop - keep executing tool calls until LLM responds with text only
        const MAX_TOOL_ITERATIONS = 10;
        let currentResponse = response;
        const allToolCalls: Array<{
          id: string;
          name: string;
          arguments: Record<string, unknown>;
          result?: unknown;
        }> = [];
        const iterationHistory: Array<{
          content: string;
          toolResults: Array<{ name: string; result: unknown }>;
        }> = [];

        for (let iteration = 0; iteration < MAX_TOOL_ITERATIONS; iteration++) {
          const iterationContent = currentResponse.message.content || '';

          // Parse tool calls from the current response
          const newToolCalls: Array<{
            id: string;
            name: string;
            arguments: Record<string, unknown>;
          }> = [];

          if (currentResponse.message.tool_calls && currentResponse.message.tool_calls.length > 0) {
            console.info('[Ollama Response] Tool calls detected (iteration %d):', iteration, currentResponse.message.tool_calls.length, 'calls');
            for (const toolCall of currentResponse.message.tool_calls) {
              let parsedArgs: Record<string, unknown>;
              if (typeof toolCall.function.arguments === 'string') {
                try {
                  parsedArgs = JSON.parse(toolCall.function.arguments);
                } catch (e) {
                  console.warn('Failed to parse tool call arguments:', toolCall.function.arguments, e);
                  parsedArgs = {};
                }
              } else if (typeof toolCall.function.arguments === 'object' && toolCall.function.arguments !== null) {
                parsedArgs = toolCall.function.arguments as Record<string, unknown>;
              } else {
                parsedArgs = {};
              }

              newToolCalls.push({
                id: toolCall.id,
                name: toolCall.function.name,
                arguments: parsedArgs,
              });
            }
          }

          // No tool calls - update with final content and exit loop
          if (newToolCalls.length === 0) {
            console.info('[Ollama Response] No tool calls (iteration %d), final content length:', iteration, iterationContent.length);
            setMessages((prev) =>
              prev.map((msg) =>
                msg.id === assistantMsgId
                  ? { ...msg, content: iterationContent, toolCalls: allToolCalls }
                  : msg
              )
            );
            break;
          }

          // Show pending tool calls in UI
          setMessages((prev) =>
            prev.map((msg) =>
              msg.id === assistantMsgId
                ? {
                    ...msg,
                    content: allToolCalls.length === 0 ? '' : msg.content,
                    toolCalls: [
                      ...allToolCalls,
                      ...newToolCalls.map((tc) => ({ ...tc, result: undefined })),
                    ],
                  }
                : msg
            )
          );

          // Execute tool calls
          const iterationToolResults: Array<{ id: string; name: string; arguments: Record<string, unknown>; result: unknown }> = [];

          for (const toolCall of newToolCalls) {
            try {
              console.info('[Tool Call] Executing tool (iteration %d):', iteration, toolCall.name, 'with arguments:', toolCall.arguments);
              const result = await executeTool(toolCall.name, toolCall.arguments, toolExecutor);
              console.info('[Tool Call] Tool result:', result);
              iterationToolResults.push({ ...toolCall, result });
            } catch (error) {
              console.error('[Tool Call] Error executing tool:', error);
              iterationToolResults.push({
                ...toolCall,
                result: { error: error instanceof Error ? error.message : 'Unknown error' },
              });
            }
          }

          // Accumulate tool calls and track iteration history
          allToolCalls.push(...iterationToolResults);
          iterationHistory.push({
            content: iterationContent,
            toolResults: iterationToolResults.map((tr) => ({ name: tr.name, result: tr.result })),
          });

          // Update assistant message with results so far
          setMessages((prev) =>
            prev.map((msg) =>
              msg.id === assistantMsgId
                ? { ...msg, content: iterationContent, toolCalls: allToolCalls }
                : msg
            )
          );

          // Build continuation messages with full conversation history
          const continuationMessages: OllamaMessage[] = [];
          continuationMessages.push({ role: 'system', content: systemPrompt });

          for (const msg of currentMessages) {
            if (msg.role === 'user') {
              continuationMessages.push({ role: 'user', content: msg.content });
            } else if (msg.role === 'assistant' && msg.id !== assistantMsgId) {
              continuationMessages.push({ role: 'assistant', content: msg.content });
              if (msg.toolCalls && msg.toolCalls.length > 0) {
                for (const tc of msg.toolCalls) {
                  if (tc.result !== undefined) {
                    continuationMessages.push({
                      role: 'tool',
                      name: tc.name,
                      content: JSON.stringify(tc.result),
                    });
                  }
                }
              }
            }
          }

          // Append each iteration's assistant message + tool results
          for (const iter of iterationHistory) {
            continuationMessages.push({ role: 'assistant', content: iter.content || '' });
            for (const tr of iter.toolResults) {
              continuationMessages.push({
                role: 'tool',
                name: tr.name,
                content: JSON.stringify(tr.result),
              });
            }
          }

          console.info('[Ollama Request] Continuing after tool execution (iteration %d) with %d messages', iteration, continuationMessages.length);

          if (abortControllerRef.current?.signal.aborted) {
            setIsPending(false);
            abortControllerRef.current = null;
            return;
          }

          currentResponse = await chat(continuationMessages, tools.length > 0 ? tools : undefined);

          if (abortControllerRef.current?.signal.aborted) {
            setIsPending(false);
            abortControllerRef.current = null;
            return;
          }
        }

        setIsPending(false);
        abortControllerRef.current = null;
      } catch (error) {
        console.error('Chat error:', error);
        setIsPending(false);
        abortControllerRef.current = null;

        // Add error message
        setMessages((prev) => [
          ...prev,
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
