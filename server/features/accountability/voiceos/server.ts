// Developer C. VoiceOS integration entrypoint: a standard MCP server over stdio
// (docs.voiceos.com/integrations/build-with-code). VoiceOS launches it from voiceos.integration.json.
// stdout carries MCP messages only; diagnostics go to stderr, which VoiceOS shows in the integration log.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createHttpServices } from './httpServices';
import { createTools } from './tools';

const server = new McpServer({ name: 'motion-planner', version: '0.1.0' });
for (const tool of createTools(createHttpServices())) {
  server.registerTool(tool.name, { title: tool.title, description: tool.description, inputSchema: tool.inputSchema, annotations: { readOnlyHint: tool.readOnly } },
    async (args: unknown) => ({ content: [{ type: 'text' as const, text: JSON.stringify(await tool.run(args)) }] }));
}
await server.connect(new StdioServerTransport());
console.error(`Motion VoiceOS MCP server ready (API ${process.env.MOTION_API_URL || 'http://127.0.0.1:3001'})`);
