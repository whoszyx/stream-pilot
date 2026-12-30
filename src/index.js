// StreamPilot MCP server (stdio). Connect it from Claude Desktop, Cursor,
// VS Code, or any MCP client — see README for config snippets.
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  ListToolsRequestSchema,
  CallToolRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import { obsClientFromEnv } from './obs-client.js';
import { loadCustomMacros } from './macros.js';
import { createTools } from './tools.js';

export function createStreamPilotServer(env = process.env) {
  const obs = obsClientFromEnv(env);

  let customMacros = {};
  try {
    customMacros = loadCustomMacros(env.STREAMPILOT_MACROS || null);
  } catch (err) {
    // A broken macros file must not kill the server; built-ins still work.
    console.error(`[stream-pilot] ${err.message} — continuing with built-in macros only.`);
  }

  const context = { obs, customMacros, previousScene: null };
  const tools = createTools(context);
  const byName = new Map(tools.map((t) => [t.name, t]));

  const server = new Server(
    { name: 'stream-pilot', version: '0.1.0' },
    { capabilities: { tools: {} } },
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: tools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })),
  }));

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const { name, arguments: args = {} } = request.params;
    const tool = byName.get(name);
    if (!tool) {
      return {
        content: [{ type: 'text', text: `Unknown tool "${name}". Available: ${[...byName.keys()].join(', ')}.` }],
        isError: true,
      };
    }
    try {
      return await tool.handler(args ?? {});
    } catch (err) {
      // Friendly, human errors back to the assistant — never crash.
      return {
        content: [{ type: 'text', text: err.message || String(err) }],
        isError: true,
      };
    }
  });

  return { server, obs, context };
}

export async function main() {
  const { server } = createStreamPilotServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error('[stream-pilot] MCP server ready on stdio. Waiting for an MCP client…');
}
