import {readFile,writeFile} from 'node:fs/promises';
import {z} from 'zod';
import {createTools} from './tools';
import type {ApplicationServices} from '../../../../shared/services';
const path=new URL('./voiceos.integration.json',import.meta.url);const manifest=JSON.parse(await readFile(path,'utf8'));
manifest.tools=createTools({} as ApplicationServices).map(t=>({...(manifest.tools.find((x:{name:string})=>x.name===t.name)||{}),name:t.name,title:t.title,description:t.description,inputSchema:z.toJSONSchema(z.object(t.inputSchema)),...(!t.readOnly?{confirmation:manifest.tools.find((x:{name:string})=>x.name===t.name)?.confirmation||{schemaVersion:1,root:{type:'card',title:t.title,children:[{type:'text',text:'Save the academic update you described. Major schedule changes still require approval.'}],footer:[{type:'actions',items:[{label:'Cancel',role:'cancel'},{label:'Confirm',role:'confirm',color:'accent'}]}]}}}:{})}));
await writeFile(path,JSON.stringify(manifest,null,2)+'\n');
