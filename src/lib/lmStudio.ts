// LM Studio client — OpenAI-compatible API
// Default: http://localhost:1234/v1/chat/completions

const LM_STUDIO_BASE_URL = import.meta.env.VITE_LM_STUDIO_BASE_URL || 'http://localhost:1234/v1';
const LM_STUDIO_API_KEY = import.meta.env.VITE_LM_STUDIO_API_KEY || 'lm-studio';
const LM_STUDIO_MODEL = import.meta.env.VITE_LM_STUDIO_MODEL || 'qwen3:8b';

export interface LmStudioMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  name?: string;
}

export interface OllamaTool {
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

export interface LmStudioToolCall {
  id: string;
  type: 'function';
  function: {
    name: string;
    arguments: string;
  };
}

export interface LmStudioChatResponse {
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
      tool_calls?: LmStudioToolCall[];
    };
  }>;
  usage?: {
    prompt_tokens: number;
    completion_tokens: number;
    total_tokens: number;
  };
}

export interface LmStudioStreamChunk {
  id: string;
  object: string;
  created: number;
  model: string;
  choices: Array<{
    index: number;
    delta: {
      role?: string;
      content?: string | null;
      tool_calls?: LmStudioToolCall[];
    };
    finish_reason: string | null;
  }>;
}

// Normalize LM Studio response to match Ollama's response shape
export function normalizeResponse(data: LmStudioChatResponse): {
  message: {
    role: string;
    content: string;
    thinking?: string;
    tool_calls?: Array<{
      id: string;
      type: 'function';
      function: { name: string; arguments: string | Record<string, unknown> };
    }>;
  };
  done: boolean;
  done_reason: string | null;
} {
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
  messages: LmStudioMessage[],
  tools?: Array<{
    type: 'function';
    function: {
      name: string;
      description: string;
      parameters: {
        type: 'object';
        properties: Record<string, { type: string; description: string }>;
        required?: string[];
      };
    };
  }>
): Promise<{
  message: {
    role: string;
    content: string;
    thinking?: string;
    tool_calls?: Array<{
      id: string;
      type: 'function';
      function: { name: string; arguments: string | Record<string, unknown> };
    }>;
  };
  done: boolean;
  done_reason: string | null;
}> {
  const url = `${LM_STUDIO_BASE_URL}/chat/completions`;

  const requestBody: {
    model: string;
    messages: Array<{ role: string; content: string; name?: string }>;
    tools?: Array<{
      type: 'function';
      function: {
        name: string;
        description: string;
        parameters: {
          type: 'object';
          properties: Record<string, { type: string; description: string }>;
          required?: string[];
        };
      };
    }>;
    stream: false;
  } = {
    model: LM_STUDIO_MODEL,
    messages: messages.map(m => ({ role: m.role, content: m.content, name: m.name })),
    stream: false,
  };

  if (tools && tools.length > 0) {
    requestBody.tools = tools;
  }

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${LM_STUDIO_API_KEY}`,
    },
    body: JSON.stringify(requestBody),
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`LM Studio API error: ${response.status} ${response.statusText} - ${errorText}`);
  }

  const data: LmStudioChatResponse = await response.json();
  return normalizeResponse(data);
}

export async function* chatStream(
  messages: LmStudioMessage[],
  tools?: Array<{
    type: 'function';
    function: {
      name: string;
      description: string;
      parameters: {
        type: 'object';
        properties: Record<string, { type: string; description: string }>;
        required?: string[];
      };
    };
  }>
): AsyncGenerator<{
  message?: {
    role?: string;
    content?: string;
    thinking?: string;
    tool_calls?: Array<{
      id: string;
      type: 'function';
      function: { name: string; arguments: string | Record<string, unknown> };
    }>;
  };
  done: boolean;
}> {
  const url = `${LM_STUDIO_BASE_URL}/chat/completions`;

  const requestBody: {
    model: string;
    messages: Array<{ role: string; content: string; name?: string }>;
    tools?: Array<{
      type: 'function';
      function: {
        name: string;
        description: string;
        parameters: {
          type: 'object';
          properties: Record<string, { type: string; description: string }>;
          required?: string[];
        };
      };
    }>;
    stream: true;
  } = {
    model: LM_STUDIO_MODEL,
    messages: messages.map(m => ({ role: m.role, content: m.content, name: m.name })),
    stream: true,
  };

  if (tools && tools.length > 0) {
    requestBody.tools = tools;
  }

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${LM_STUDIO_API_KEY}`,
    },
    body: JSON.stringify(requestBody),
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`LM Studio API error: ${response.status} ${response.statusText} - ${errorText}`);
  }

  if (!response.body) {
    throw new Error('No response body from LM Studio API');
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
          const chunk: LmStudioStreamChunk = JSON.parse(jsonStr);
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
          console.warn('Failed to parse LM Studio chunk:', jsonStr, e);
        }
      }
    }
  } finally {
    reader.releaseLock();
  }
}

export async function checkLmStudioConnection(): Promise<boolean> {
  try {
    const response = await fetch(`${LM_STUDIO_BASE_URL}/models`, {
      method: 'GET',
    });
    return response.ok;
  } catch {
    return false;
  }
}

export async function checkModelAvailable(): Promise<boolean> {
  try {
    const response = await fetch(`${LM_STUDIO_BASE_URL}/models`);
    if (!response.ok) return false;

    const data = await response.json();
    const models = data.data || data.models || [];
    return models.some((m: { id: string; model?: string }) =>
      m.id === LM_STUDIO_MODEL || m.model === LM_STUDIO_MODEL
    );
  } catch {
    return false;
  }
}
