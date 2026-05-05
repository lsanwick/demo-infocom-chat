import { getGameRunner } from './zmachine';
import type { OllamaTool } from './lmStudio';

export type ToolExecutor = {
  sendGameCommand: (command: string) => Promise<{ output: string; error: boolean }>;
};

export const tools: OllamaTool[] = [
  {
    type: 'function',
    function: {
      name: 'sendGameCommand',
      description: `Execute a command in the Infocom text adventure game.

      CRITICAL: You MUST call this tool for EVERY user message. The user is playing a game and
      expects their input to be translated into game commands. Never respond without making at
      least one tool call.

      If the user's message contains MULTIPLE actions (e.g., "go north then east then look"),
      you MUST make SEPARATE tool calls for each action in sequence. Show the player the result
      of each command as you progress through their request.

      Common commands:
      - Movement: NORTH (or N), SOUTH (S), EAST (E), WEST (W), UP, DOWN, ENTER, EXIT
      - Looking: LOOK (or L), EXAMINE [thing] (or X [thing])
      - Inventory: INVENTORY (or I)
      - Taking/Dropping: TAKE [item], DROP [item], PUT [item] IN [container]
      - Interaction: OPEN [thing], CLOSE [thing], READ [thing], TURN ON [thing]
      - Combat: ATTACK [creature] WITH [weapon], KILL [creature]
      - Meta: SAVE, RESTORE, RESTART, QUIT, SCORE, VERBOSE, BRIEF

      ALWAYS attempt to translate ANY user input into game commands, even if it seems unusual.
      Be creative! If the user says something conversational, interpret it as a game action:
      - "What's going on?" -> LOOK
      - "I'm bored" -> LOOK or INVENTORY
      - "hello" -> LOOK (show them where they are)
      - "help" -> LOOK (to remind them of their surroundings)
      - "what now?" -> LOOK
      - Greetings or casual chat -> interpret as interest in the current situation

      Multi-step examples (make SEPARATE tool calls for each):
      - "go north and then west" -> NORTH, then WEST (2 calls)
      - "take the lamp, turn it on, and go down" -> TAKE LAMP, TURN ON LAMP, DOWN (3 calls)
      - "look around, grab everything, check inventory" -> LOOK, TAKE ALL, INVENTORY (3 calls)

      Single command examples:
      - "What do I have?" -> INVENTORY
      - "Look around" -> LOOK
      - "Pick up the sword" -> TAKE SWORD
      - "Go through the door" -> ENTER or appropriate direction`,
      parameters: {
        type: 'object',
        properties: {
          command: {
            type: 'string',
            description: 'The Infocom command to execute (e.g., "TAKE LAMP", "GO NORTH", "INVENTORY")',
          },
        },
        required: ['command'],
      },
    },
  },
];

export async function executeTool(
  toolName: string,
  args: Record<string, unknown>,
  executor: ToolExecutor
): Promise<unknown> {
  if (toolName === 'sendGameCommand') {
    const command = typeof args.command === 'string' ? args.command : String(args.command);
    console.info('[Game Command] Executing command:', command);
    const result = await executor.sendGameCommand(command);
    console.info('[Game Command] Response:', result);
    return result;
  }
  throw new Error(`Unknown tool: ${toolName}`);
}

export function createToolExecutor(): ToolExecutor {
  return {
    sendGameCommand: async (command: string) => {
      const runner = getGameRunner();
      if (!runner) {
        return { output: 'Game not initialized. Please refresh the page.', error: true };
      }
      if (!runner.isWaitingForInput()) {
        return { output: 'Game is not ready for input.', error: true };
      }

      try {
        console.info('[Game Engine] Sending command to game:', command);
        const output = await runner.sendCommand(command);
        console.info('[Game Engine] Game response:', output);
        return { output, error: false };
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Unknown error';
        console.error('[Game Engine] Error executing command:', message);
        return { output: `Error: ${message}`, error: true };
      }
    },
  };
}
