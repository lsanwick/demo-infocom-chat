import { useState, useCallback, useRef } from 'react';
import { chatStream, type OllamaMessage, type OllamaTool } from './ollama';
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
  submit: (options?: { streamResponse?: boolean }) => Promise<void>;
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
        let assistantContent = '';
        const toolCalls: Array<{
          id: string;
          name: string;
          arguments: Record<string, unknown>;
        }> = [];

        setMessages((prev) => [
          ...prev,
          {
            id: assistantMsgId,
            role: 'assistant',
            content: '',
            toolCalls: [],
          },
        ]);

        // Stream response - always include tools if available
        console.info('[Ollama Request] Sending request with', ollamaMessages.length, 'messages and', tools.length, 'tools');
        if (tools.length > 0) {
          console.info('[Ollama Request] Tools available:', tools.map(t => t.function.name));
        }
        const stream = chatStream(ollamaMessages, tools.length > 0 ? tools : undefined);

        for await (const chunk of stream) {
          if (abortControllerRef.current?.signal.aborted) {
            break;
          }

          if (chunk.message) {
            // Accumulate content
            if (chunk.message.content) {
              assistantContent += chunk.message.content;
            }

            // Handle tool calls
            if (chunk.message.tool_calls) {
              console.info('[Stream] Tool calls detected in chunk:', chunk.message.tool_calls.length, 'calls');
              for (const toolCall of chunk.message.tool_calls) {
                const existingIndex = toolCalls.findIndex((tc) => tc.id === toolCall.id);

                // Parse arguments - handle both string and object formats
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

                if (existingIndex >= 0) {
                  // Update existing tool call
                  toolCalls[existingIndex] = {
                    id: toolCall.id,
                    name: toolCall.function.name,
                    arguments: parsedArgs,
                  };
                } else {
                  // Add new tool call
                  toolCalls.push({
                    id: toolCall.id,
                    name: toolCall.function.name,
                    arguments: parsedArgs,
                  });
                }
              }
            }

            // Update assistant message
            setMessages((prev) =>
              prev.map((msg) =>
                msg.id === assistantMsgId
                  ? {
                      ...msg,
                      content: assistantContent,
                      toolCalls: toolCalls.map((tc) => ({
                        ...tc,
                        result: undefined,
                      })),
                    }
                  : msg
              )
            );
          }

          if (chunk.done) {
            break;
          }
        }

        // Execute tool calls if any
        console.info('[Tool Execution] Stream complete. Checking for tool calls. Found:', toolCalls.length, 'calls');
        if (toolCalls.length === 0 && tools.length > 0) {
          console.warn('[Tool Execution] WARNING: No tool calls detected but tools are available! Model responded with:', assistantContent.substring(0, 100));
          console.info('[Tool Execution] Fallback: Automatically calling sendGameCommand');

          // Fallback: If no tool calls detected, automatically call sendGameCommand
          // Try to intelligently determine the command from user input
          let fallbackCommand = 'LOOK'; // Default to LOOK
          const upperMessage = userMessage.toUpperCase().trim();

          // If the message looks like a direct command (short, all caps words, common verbs), use it
          if (upperMessage.length < 50 && /^(GO|TAKE|DROP|OPEN|CLOSE|READ|EXAMINE|LOOK|INVENTORY|NORTH|SOUTH|EAST|WEST|UP|DOWN|ENTER|EXIT)/i.test(upperMessage)) {
            fallbackCommand = upperMessage;
          } else if (upperMessage.includes('OPEN')) {
            fallbackCommand = 'OPEN ' + upperMessage.replace(/.*OPEN\s+/, '').split(/\s+/).slice(0, 3).join(' ');
          } else if (upperMessage.includes('GO') || upperMessage.includes('MOVE') || upperMessage.includes('WALK')) {
            fallbackCommand = upperMessage.replace(/.*(GO|MOVE|WALK)\s+/, '').split(/\s+/)[0] || 'LOOK';
            if (!['NORTH', 'SOUTH', 'EAST', 'WEST', 'UP', 'DOWN', 'IN', 'OUT'].includes(fallbackCommand)) {
              fallbackCommand = 'LOOK';
            }
          } else if (upperMessage.includes('TAKE') || upperMessage.includes('GET') || upperMessage.includes('PICK')) {
            fallbackCommand = 'TAKE ' + upperMessage.replace(/.*(TAKE|GET|PICK)\s+/, '').split(/\s+/).slice(0, 3).join(' ');
          }

          const fallbackToolCall = {
            id: `fallback-${Date.now()}`,
            name: 'sendGameCommand',
            arguments: { command: fallbackCommand },
          };
          toolCalls.push(fallbackToolCall);

          // Update assistant message to include the fallback tool call
          assistantContent = assistantContent || '';

          setMessages((prev) =>
            prev.map((msg) =>
              msg.id === assistantMsgId
                ? {
                    ...msg,
                    content: assistantContent,
                    toolCalls: [{
                      id: fallbackToolCall.id,
                      name: fallbackToolCall.name,
                      arguments: fallbackToolCall.arguments,
                      result: undefined,
                    }],
                  }
                : msg
            )
          );
        }
        if (toolCalls.length > 0) {
          const toolResults: Array<{ id: string; name: string; arguments: Record<string, unknown>; result: unknown }> = [];

          for (const toolCall of toolCalls) {
            try {
              console.info('[Tool Call] Executing tool:', toolCall.name, 'with arguments:', toolCall.arguments);
              const result = await executeTool(toolCall.name, toolCall.arguments, toolExecutor);
              console.info('[Tool Call] Tool result:', result);
              toolResults.push({
                ...toolCall,
                result,
              });
            } catch (error) {
              console.error('[Tool Call] Error executing tool:', error);
              toolResults.push({
                ...toolCall,
                result: {
                  error: error instanceof Error ? error.message : 'Unknown error',
                },
              });
            }
          }

          // Update assistant message with tool results
          setMessages((prev) =>
            prev.map((msg) =>
              msg.id === assistantMsgId
                ? {
                    ...msg,
                    toolCalls: toolResults,
                  }
                : msg
            )
          );

          // Continue conversation with tool results
          // Build messages for the continuation API call
          // We need: system, all previous messages, assistant message with tool calls, tool results
          const updatedOllamaMessages: OllamaMessage[] = [];

          // Add system message
          updatedOllamaMessages.push({ role: 'system', content: systemPrompt });

          // Add all previous messages (excluding system and the current assistant message)
          for (const msg of messages) {
            if (msg.role === 'user') {
              updatedOllamaMessages.push({ role: 'user', content: msg.content });
            } else if (msg.role === 'assistant' && msg.id !== assistantMsgId) {
              updatedOllamaMessages.push({ role: 'assistant', content: msg.content });
            }
          }

          // Add the current assistant message with tool calls
          updatedOllamaMessages.push({
            role: 'assistant',
            content: assistantContent || '',
          });

          // Add tool results
          for (const toolResult of toolResults) {
            updatedOllamaMessages.push({
              role: 'tool',
              name: toolResult.name,
              content: JSON.stringify(toolResult.result),
            });
          }

          // Stream final response after tool execution
          console.info('[Ollama Request] Continuing after tool execution with', updatedOllamaMessages.length, 'messages and', tools.length, 'tools');
          let finalContent = assistantContent;
          const finalStream = chatStream(updatedOllamaMessages, tools.length > 0 ? tools : undefined);

          for await (const chunk of finalStream) {
            if (abortControllerRef.current?.signal.aborted) {
              break;
            }

            if (chunk.message?.content) {
              finalContent += chunk.message.content;
              setMessages((prev) =>
                prev.map((msg) =>
                  msg.id === assistantMsgId ? { ...msg, content: finalContent } : msg
                )
              );
            }

            // Check for tool calls in continuation stream (shouldn't happen, but log if it does)
            if (chunk.message?.tool_calls) {
              console.warn('[Stream] Unexpected tool calls in continuation stream:', chunk.message.tool_calls);
            }

            if (chunk.done) {
              break;
            }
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
