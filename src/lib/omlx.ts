// oMLX client — OpenAI-compatible API
// Default: http://localhost:8000/v1/chat/completions

const OMLX_BASE_URL = import.meta.env.VITE_OMLX_BASE_URL || 'http://localhost:8000/v1';
const OMLX_API_KEY = import.meta.env.VITE_OMLX_API_KEY || '';
const OMLX_MODEL = import.meta.env.VITE_OMLX_MODEL || 'Qwen4-35B-A3B-oQ4e-mtp';

function authHeaders(): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (OMLX_API_KEY) {
    headers['Authorization'] = `Bearer ${OMLX_API_KEY}`;
  }
  return headers;
}

export interface OmlxToolCall {
  id: string;
  type: 'function';
  function: {
    name: string;
    arguments: string;
  };
}

export interface OmlxMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | null;
  name?: string;
  tool_call_id?: string;
  tool_calls?: OmlxToolCall[];
}

export interface ChatTool {
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: {
      type: 'object';
      properties: Record<string, {
        type: string;
        description: string;
      }>;
      required?: string[];
    };
  };
}

export interface OmlxChatResponse {
  id: string;
  object: string;
  created: number;
  model: string;
  choices: Array<{
    index: number;
    finish_reason: string | null;
    message: {
      role: string;
      content: string | null;
      tool_calls?: OmlxToolCall[];
    };
  }>;
  usage?: {
    prompt_tokens: number;
    completion_tokens: number;
    total_tokens: number;
  };
}

export interface OmlxStreamChunk {
  id: string;
  object: string;
  created: number;
  model: string;
  choices: Array<{
    index: number;
    delta: {
      role?: string;
      content?: string | null;
      tool_calls?: OmlxToolCall[];
    };
    finish_reason: string | null;
  }>;
}

export interface ChatResponse {
  message: {
    role: string;
    content: string;
    tool_calls?: Array<{
      id: string;
      type: 'function';
      function: { name: string; arguments: string | Record<string, unknown> };
    }>;
  };
  done: boolean;
  done_reason: string | null;
}

export function normalizeResponse(data: OmlxChatResponse): ChatResponse {
  const choice = data.choices[0];
  return {
    message: {
      role: choice.message.role,
      content: choice.message.content || '',
      tool_calls: choice.message.tool_calls?.map(tc => ({
        id: tc.id,
        type: tc.type,
        function: { name: tc.function.name, arguments: tc.function.arguments },
      })),
    },
    done: true,
    done_reason: choice.finish_reason,
  };
}

export async function chat(
  messages: OmlxMessage[],
  tools?: ChatTool[]
): Promise<ChatResponse> {
  const url = `${OMLX_BASE_URL}/chat/completions`;

  const requestBody: {
    model: string;
    messages: OmlxMessage[];
    tools?: ChatTool[];
    stream: boolean;
  } = {
    model: OMLX_MODEL,
    messages,
    stream: false,
  };

  if (tools && tools.length > 0) {
    requestBody.tools = tools;
  }

  const response = await fetch(url, {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify(requestBody),
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`oMLX API error: ${response.status} ${response.statusText} - ${errorText}`);
  }

  const data: OmlxChatResponse = await response.json();
  return normalizeResponse(data);
}

export async function* chatStream(
  messages: OmlxMessage[],
  tools?: ChatTool[]
): AsyncGenerator<{
  message?: {
    role?: string;
    content?: string;
    tool_calls?: Array<{
      id: string;
      type: 'function';
      function: { name: string; arguments: string | Record<string, unknown> };
    }>;
  };
  done: boolean;
}> {
  const url = `${OMLX_BASE_URL}/chat/completions`;

  const requestBody: {
    model: string;
    messages: OmlxMessage[];
    tools?: ChatTool[];
    stream: boolean;
  } = {
    model: OMLX_MODEL,
    messages,
    stream: true,
  };

  if (tools && tools.length > 0) {
    requestBody.tools = tools;
  }

  const response = await fetch(url, {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify(requestBody),
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`oMLX API error: ${response.status} ${response.statusText} - ${errorText}`);
  }

  if (!response.body) {
    throw new Error('No response body from oMLX API');
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';

      for (const line of lines) {
        if (line.trim() === '' || line.trim() === 'data: [DONE]') continue;
        if (!line.startsWith('data: ')) continue;

        const jsonStr = line.slice(6);
        if (!jsonStr.trim()) continue;

        try {
          const chunk: OmlxStreamChunk = JSON.parse(jsonStr);
          const choice = chunk.choices[0];
          const delta = choice.delta;

          if (delta?.content) {
            yield {
              message: {
                role: delta.role || 'assistant',
                content: delta.content,
              },
              done: false,
            };
          }

          if (delta?.tool_calls) {
            yield {
              message: {
                role: delta.role || 'assistant',
                content: '',
                tool_calls: delta.tool_calls,
              },
              done: false,
            };
          }

          if (choice.finish_reason) {
            yield { done: true };
          }
        } catch (e) {
          console.warn('Failed to parse oMLX chunk:', jsonStr, e);
        }
      }
    }
  } finally {
    reader.releaseLock();
  }
}

export async function checkOmlxConnection(): Promise<boolean> {
  try {
    const response = await fetch(`${OMLX_BASE_URL}/models`, {
      method: 'GET',
      headers: authHeaders(),
    });
    return response.ok;
  } catch {
    return false;
  }
}

export async function checkModelAvailable(): Promise<boolean> {
  try {
    const response = await fetch(`${OMLX_BASE_URL}/models`, {
      headers: authHeaders(),
    });
    if (!response.ok) return false;

    const data = await response.json();
    const models = data.data || data.models || [];
    return models.some((m: { id: string; model?: string }) =>
      m.id === OMLX_MODEL || m.model === OMLX_MODEL
    );
  } catch {
    return false;
  }
}
