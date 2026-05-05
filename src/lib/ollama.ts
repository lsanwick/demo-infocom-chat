export interface OllamaMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  name?: string; // For tool messages
}

export interface OllamaToolCall {
  id: string;
  type: 'function';
  function: {
    name: string;
    arguments: string | Record<string, unknown>; // JSON string or object
  };
}

export interface OllamaStreamChunk {
  message?: {
    role?: string;
    content?: string;
    thinking?: string;
    tool_calls?: OllamaToolCall[];
  };
  done: boolean;
}

export interface OllamaChatResponse {
  message: {
    role: string;
    content: string;
    thinking?: string;
    tool_calls?: OllamaToolCall[];
  };
  done: boolean;
  done_reason?: string;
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

const OLLAMA_BASE_URL = import.meta.env.VITE_OLLAMA_BASE_URL || 'http://localhost:11434';
const OLLAMA_MODEL = import.meta.env.VITE_OLLAMA_MODEL || 'qwen2.5:7b';

export async function* chatStream(
  messages: OllamaMessage[],
  tools?: OllamaTool[]
): AsyncGenerator<OllamaStreamChunk, void, unknown> {
  const url = `${OLLAMA_BASE_URL}/api/chat`;

  const requestBody: {
    model: string;
    messages: OllamaMessage[];
    tools?: OllamaTool[];
    stream: boolean;
  } = {
    model: OLLAMA_MODEL,
    messages,
    stream: true,
  };

  if (tools && tools.length > 0) {
    requestBody.tools = tools;
  }

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(requestBody),
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`Ollama API error: ${response.status} ${response.statusText} - ${errorText}`);
  }

  if (!response.body) {
    throw new Error('No response body from Ollama API');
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
      buffer = lines.pop() || ''; // Keep incomplete line in buffer

      for (const line of lines) {
        if (line.trim() === '') continue;

        try {
          const chunk: OllamaStreamChunk = JSON.parse(line);
          yield chunk;
        } catch (e) {
          // Skip invalid JSON lines
          console.warn('Failed to parse Ollama chunk:', line, e);
        }
      }
    }

    // Process any remaining buffer
    if (buffer.trim()) {
      try {
        const chunk: OllamaStreamChunk = JSON.parse(buffer);
        yield chunk;
      } catch (e) {
        console.warn('Failed to parse final Ollama chunk:', buffer, e);
      }
    }
  } finally {
    reader.releaseLock();
  }
}

export async function chat(
  messages: OllamaMessage[],
  tools?: OllamaTool[]
): Promise<OllamaChatResponse> {
  const url = `${OLLAMA_BASE_URL}/api/chat`;

  const requestBody: {
    model: string;
    messages: OllamaMessage[];
    tools?: OllamaTool[];
    stream: boolean;
  } = {
    model: OLLAMA_MODEL,
    messages,
    stream: false,
  };

  if (tools && tools.length > 0) {
    requestBody.tools = tools;
  }

  console.log('[OLLAMA API] Making request to:', url);
  console.log('[OLLAMA API] Model:', OLLAMA_MODEL);
  console.log('[OLLAMA API] Messages count:', messages.length);
  console.log('[OLLAMA API] Tools count:', tools?.length || 0);
  if (tools && tools.length > 0) {
    console.log('[OLLAMA API] Tool names:', tools.map(t => t.function.name));
  }
  console.log('[OLLAMA API] Stream:', false);
  console.log('[OLLAMA API] Request body (first 2000 chars):', JSON.stringify(requestBody, null, 2).substring(0, 2000));

  const fetchStartTime = Date.now();
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(requestBody),
  });
  const fetchDuration = Date.now() - fetchStartTime;

  console.log('[OLLAMA API] Response status:', response.status, response.statusText);
  console.log('[OLLAMA API] Fetch duration:', fetchDuration, 'ms');

  if (!response.ok) {
    const errorText = await response.text();
    console.error('[OLLAMA API] Error response:', errorText);
    throw new Error(`Ollama API error: ${response.status} ${response.statusText} - ${errorText}`);
  }

  const data: OllamaChatResponse = await response.json();
  console.log('[OLLAMA API] Response received');
  console.log('[OLLAMA API] Response done:', data.done);
  console.log('[OLLAMA API] Response done_reason:', data.done_reason);
  console.log('[OLLAMA API] Response message role:', data.message.role);
  console.log('[OLLAMA API] Response message content length:', data.message.content?.length || 0);
  console.log('[OLLAMA API] Response message has thinking:', !!data.message.thinking);
  console.log('[OLLAMA API] Response message has tool_calls:', !!(data.message.tool_calls && data.message.tool_calls.length > 0));
  if (data.message.tool_calls && data.message.tool_calls.length > 0) {
    console.log('[OLLAMA API] Response tool_calls count:', data.message.tool_calls.length);
  }

  return data;
}

export async function checkOllamaConnection(): Promise<boolean> {
  try {
    const response = await fetch(`${OLLAMA_BASE_URL}/api/tags`, {
      method: 'GET',
    });
    return response.ok;
  } catch {
    return false;
  }
}

export async function checkModelAvailable(): Promise<boolean> {
  try {
    const response = await fetch(`${OLLAMA_BASE_URL}/api/tags`);
    if (!response.ok) return false;

    const data = await response.json();
    const models = data.models || [];
    return models.some((m: { name: string }) => m.name === OLLAMA_MODEL || m.name.startsWith(`${OLLAMA_MODEL}:`));
  } catch {
    return false;
  }
}
