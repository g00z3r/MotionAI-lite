import {StdioServerTransport} from '@modelcontextprotocol/sdk/server/stdio.js';
import {createMcpServer} from './mcp';
await createMcpServer().connect(new StdioServerTransport());
console.error(`Motion VoiceOS MCP ready (API ${process.env.MOTION_API_URL||'http://127.0.0.1:3001'})`);
