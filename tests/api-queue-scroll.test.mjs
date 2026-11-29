import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const source=readFileSync(new URL('../dist/app.js',import.meta.url),'utf8');
const code=source.slice(source.indexOf('async function queueAPIActionResults(c,record){'),source.indexOf('\nfunction manualCommandsDialog('));
for(const active of [true,false])test('completed API queue '+(active?'scrolls the active chat to the bottom':'preserves the other active chat'),async()=>{
 const rendered=[],model={provider:'fixture',id:'model'},c={id:'chat',sendQueue:[{model,message:{role:'user',text:'Hi'}}],messages:[]};
 const context=vm.createContext({state:{active:active?'chat':'another',chats:[c]},render:scroll=>rendered.push(scroll),renderNav(){},readyChat:async()=>{},chatRequest:async()=>({text:'Hello',actions:[]}),historyMessages:x=>x,nameAPIChat:async()=>{},crypto:{randomUUID:()=> 'reply'},notice(){},updateCatalog(){}});
 vm.runInContext(code,context);await context.drainAPIQueue(c);
 assert.equal(c.pending,false);assert.equal(c.sendingAPI,false);assert.equal(c.messages.at(-1).text,'Hello');
 if(active)assert.equal(rendered.at(-1),true);else assert.deepEqual(rendered,[]);
});

test('API action results wait for every decision and automatically return once to the proposing model',async()=>{
 const model={provider:'fixture',id:'original'};
 const record={model,role:'assistant',actions:[{type:'read_file',status:'done',result:'file output'},{type:'edit_file',status:'pending'}]};
 const c={id:'chat',mode:'api',messages:[record],model:{id:'different'}};
 const requests=[];
 const context=vm.createContext({state:{active:c.id,chats:[c]},render(){},renderNav(){},readyChat:async()=>{},historyMessages:x=>x,nameAPIChat:async()=>{},crypto:{randomUUID:()=> 'message'},notice(){},updateCatalog(){},chatRequest:async(_url,payload)=>{requests.push(payload);return {text:'Received',actions:[]};}});
 vm.runInContext(code,context);
 await context.queueAPIActionResults(c,record);
 assert.equal(requests.length,0);
 record.actions[1].status='rejected';
 await Promise.all([context.queueAPIActionResults(c,record),context.queueAPIActionResults(c,record)]);
 assert.equal(requests.length,1);
 assert.equal(requests[0].model,'original');
 assert.match(c.messages[1].text,/file output/);
 assert.match(c.messages[1].text,/rejected/);
 assert.equal(record.apiResultStatus,'sent');
});