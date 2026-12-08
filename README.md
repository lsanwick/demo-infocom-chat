# Infocom Chat

Play classic Infocom text adventures using natural language, powered by a local [oMLX](https://omlx.ai) server.

Instead of typing precise parser commands like `TAKE LAMP` or `GO NORTH`, just say what you want to do: "grab the lamp and head north." A local LLM translates your natural language into game commands, making the experience feel like the game itself got smarter.

## Features

- **Natural Language Input**: Type conversational commands instead of learning parser syntax
- **Multi-step Commands**: Say "go north, open the mailbox, and read the leaflet" and watch it happen
- **Immersive Experience**: The AI acts as the game narrator, keeping you in the story
- **Any Z-machine Game**: Works with Infocom classics (.z3, .z5, .z8 files)
- **Runs in Browser**: No server required - the Z-machine interpreter runs entirely client-side
- **Local LLM**: All AI inference happens on your own Mac via oMLX - no data leaves your machine

## Quick Start

```bash
# 1. Install and start oMLX (https://omlx.ai), then load a model
#    (default: Qwen4-35B-A3B-oQ4e-mtp)

# 2. Set up this app
npm install
cp .env.example .env
# Edit .env: set VITE_OMLX_API_KEY (from ~/.omlx/settings.json -> auth.api_key)
#            and VITE_OMLX_MODEL if you loaded a different model

npm run dev
```

## How It Works

1. **JSZM** - A JavaScript Z-machine interpreter runs the original game files in the browser
2. **oMLX** - A local OpenAI-compatible LLM server translates natural language to parser commands via tool calls
3. The AI is prompted to stay in character as the game narrator, translating errors and responses to feel native to the game world

## Configuration

Set oMLX connection details in `.env`:

```
VITE_OMLX_BASE_URL=/v1          # uses the Vite dev proxy (see vite.config.ts)
VITE_OMLX_API_KEY=your_api_key  # from ~/.omlx/settings.json (auth.api_key)
VITE_OMLX_MODEL=Qwen4-35B-A3B-oQ4e-mtp
```

## Adding Games

Place Z-machine game files (.z3, .z5, .z8) in the `public/` directory and add an entry in `src/lib/games.ts`.

## Built With

- [oMLX](https://omlx.ai) - Local LLM inference with OpenAI-compatible API and tool calling
- [JSZM](https://github.com/DLehenbauer/jszm) - JavaScript Z-Machine interpreter
- [Vite](https://vitejs.dev) + [React](https://react.dev) - Frontend framework
