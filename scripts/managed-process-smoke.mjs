import {managedProcess} from '../companion/managed-process.mjs';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
const root=await mkdtemp(path.join(tmpdir(),'mokel-run-test-'));
let id;
try{
 await writeFile(path.join(root,'index.html'),'preview running');
 await writeFile(path.join(root,'.env'),'EXCLUDED_FIXTURE');
 const command="test ! -e .env && node -e \"require('http').createServer((q,s)=>s.end('ready')).listen(8080,()=>console.log('preview running'))\"";
 const started=JSON.parse(await managedProcess(root,{type:'start_process',command}));
 id=started.process_id;
 await assert.rejects(managedProcess(root+'-different',{type:'read_process_output',process_id:id}),/Unknown process/);
 let report;
 for(let i=0;i<20;i++){
  report=JSON.parse(await managedProcess(root,{type:'read_process_output',process_id:id}));
  if(report.output.includes('preview running'))break;
  await delay(300);
 }
 assert.equal(report.status,'running');assert.match(report.output,/preview running/);
 console.log('Isolated server started. Read its output and verified workspace ownership.');
}finally{
 if(id){await managedProcess(root,{type:'stop_process',process_id:id});await assert.rejects(managedProcess(root,{type:'read_process_output',process_id:id}),/Unknown process/);}
 await rm(root,{recursive:true,force:true});
}
