import express from 'express';
import {randomUUID} from 'node:crypto';
import {StreamableHTTPServerTransport} from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import {isInitializeRequest} from '@modelcontextprotocol/sdk/types.js';
import {createMcpServer} from './mcp';
// Optional localhost URL transport for VoiceOS builds that accept an MCP URL instead of a folder.
const app=express();app.use(express.json());const sessions=new Map<string,StreamableHTTPServerTransport>();
app.all('/mcp',async(req,res)=>{
 try{
  const id=req.header('mcp-session-id');let transport=id?sessions.get(id):undefined;
  if(!transport){if(id||req.method!=='POST'||!isInitializeRequest(req.body)){res.status(400).json({error:'Initialize a new MCP session first.'});return;}
   if(sessions.size>=20){res.status(503).json({error:'Too many MCP sessions.'});return;}
   const server=createMcpServer();transport=new StreamableHTTPServerTransport({sessionIdGenerator:()=>randomUUID(),onsessioninitialized:id=>{sessions.set(id,transport!);}});transport.onclose=()=>{if(transport?.sessionId)sessions.delete(transport.sessionId);};await server.connect(transport);
  }
  await transport.handleRequest(req,res,req.body);
 }catch(e){console.error(e);if(!res.headersSent)res.status(500).json({error:'MCP request failed.'});}
});
app.listen(Number(process.env.MCP_PORT||3002),'127.0.0.1',()=>console.error('Motion MCP URL http://127.0.0.1:3002/mcp'));
