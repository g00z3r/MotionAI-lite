import {McpServer} from '@modelcontextprotocol/sdk/server/mcp.js';
import {createHttpServices} from './httpServices';
import {createTools} from './tools';
import type {ApplicationServices} from '../../../../shared/services';
export function createMcpServer(services:ApplicationServices=createHttpServices()){
 const server=new McpServer({name:'motion-planner',version:'0.2.0'});let queue:Promise<unknown>=Promise.resolve();
 for(const tool of createTools(services))server.registerTool(tool.name,{title:tool.title,description:tool.description,inputSchema:tool.inputSchema,annotations:{readOnlyHint:tool.readOnly}},async(args:unknown)=>{
  const result=queue.then(()=>tool.run(args));queue=result.catch(()=>{});
  try{return {content:[{type:'text' as const,text:JSON.stringify(await result)}]};}catch(error){return {isError:true,content:[{type:'text' as const,text:JSON.stringify({code:(error as {code?:string}).code||'TOOL_ERROR',message:error instanceof Error?error.message:'Tool failed.'})}]};}
 });return server;
}
