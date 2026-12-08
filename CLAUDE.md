# CLAUDE.md

This file provides guidance to Claude Code when working on this repository.

## Project Overview

Infocom Chat is a demo that lets users play classic Infocom text adventures using natural language. It demonstrates LLM tool calling by translating conversational input into Z-machine parser commands, using a local oMLX server (OpenAI-compatible API).

## Architecture

- **`src/lib/omlx.ts`** - Client for the oMLX OpenAI-compatible API (`/v1/chat/completions`, `/v1/models`). Base URL, API key, and model come from `VITE_OMLX_*` env vars.
- **`src/lib/useOmlxChat.ts`** - React hook that drives the chat loop: builds OpenAI-format messages, calls `chat()`, executes tool calls, and feeds tool results back until the model produces a final response.
- **`src/lib/zmachine.ts`** - Wrapper around JSZM that bridges the generator-based I/O with async/await. The Z-machine uses generators for `print` and `read` operations; we override these and drive execution with `.next()`.
- **`src/lib/tools.ts`** - Defines the `sendGameCommand` tool schema and executor.
- **`src/App.tsx`** - Main React app with system prompt, chat UI, and oMLX connection check on startup.

## Key Patterns

### JSZM Generator Pattern
The Z-machine interpreter uses generators for I/O. We override `print` to accumulate output and `read` to yield a marker, then resume with `.next(userInput)`:

```typescript
this.game.read = function* (maxlen) {
  const input = yield { type: 'INPUT_NEEDED', maxlen };
  return input;
};
```

### Tool Definition
Tools are defined in OpenAI function-calling format (`ChatTool` in `src/lib/omlx.ts`) and passed to the chat completions API:

```typescript
const tool: ChatTool = {
  type: 'function',
  function: {
    name: 'sendGameCommand',
    description: '...',
    parameters: { type: 'object', properties: { command: { type: 'string', description: '...' } }, required: ['command'] },
  },
};
```

### System Prompt Philosophy
The system prompt instructs the AI to BE the game, not a helper. It should:
- Never break the fourth wall
- Translate parser errors into in-world responses
- Avoid meta-commentary like "The game says..." or "Would you like to..."

## Commands

```bash
npm run dev         # Start dev server (proxies /v1 to oMLX at localhost:8000)
npm run check-types # Type-check without building (fast)
npm run build       # Production build
npm run preview     # Preview production build
```

**Note:** Use `npm run check-types` to verify TypeScript compiles correctly. It's much faster than `npm run build` since it skips the Vite bundling step.

## Environment

Copy `.env.example` to `.env` and configure:

- `VITE_OMLX_BASE_URL` - oMLX API base (default `/v1`, which the Vite dev server proxies to `http://localhost:8000`)
- `VITE_OMLX_API_KEY` - oMLX API key from `~/.omlx/settings.json` (`auth.api_key`); empty if auth is disabled
- `VITE_OMLX_MODEL` - Model id as served by oMLX (default `Qwen4-35B-A3B-oQ4e-mtp`)

## Dependencies

- `jszm` - Z-machine interpreter (installed from GitHub)
- `react` / `react-dom` - UI

No AI SDK dependencies: the app talks directly to the local oMLX OpenAI-compatible API via `fetch`.
