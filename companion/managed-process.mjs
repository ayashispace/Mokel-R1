import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {randomUUID} from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {excludedDirectories,sensitive} from './initialization.mjs';

const exec=promisify(execFile);
const image='node:22-bookworm-slim';
const tasks=new Map();
async function docker(args){
 try{return (await exec('docker',args,{timeout:25000,maxBuffer:256*1024,windowsHide:true})).stdout.trim();}
 catch(error){if(error.code==='ENOENT')throw Error('Managed processes require Docker with Linux containers and the local '+image+' image.');throw Error(String(error.stderr||error.message).slice(-2000));}
}
async function snapshot(root,folder){
 let count=0,total=0;
 async function copy(relative){
  for(const item of await fs.readdir(path.join(root,relative),{withFileTypes:true})){
   if(++count>5000)throw Error('Preview workspace exceeds 5,000 entries.');
   if(item.name.startsWith('.')||excludedDirectories.has(item.name)||sensitive(item.name)||/\.(?:jks|kdbx|pfx)$/i.test(item.name))continue;
   const next=path.join(relative,item.name),src=path.join(root,next),dst=path.join(folder,next);
   if(item.isDirectory()){await fs.mkdir(dst);await copy(next);}
   else if(item.isFile()){
    const st=await fs.lstat(src);
    if(!st.isFile()||st.nlink!==1)continue;
    total+=st.size;if(total>32*1024*1024)throw Error('Preview workspace exceeds 32 MB.');
    await fs.copyFile(src,dst);await fs.chmod(dst,0o644);
   }
  }
 }
 await copy('');
}
async function dispose(task){
 await docker(['rm','-f',task.name]);
 tasks.delete(task.id);
 clearTimeout(task.timer);
 await fs.rm(task.folder,{recursive:true,force:true,maxRetries:3});
}
export async function managedProcess(root,a){
 if(a.type!=='start_process'){
  const task=tasks.get(a.process_id);
  if(!task||task.root!==root)throw Error('Unknown process in this workspace.');
  if(a.type==='stop_process'){await dispose(task);return 'Process stopped and isolated workspace removed.';}
  const state=JSON.parse(await docker(['inspect','--format','{{json .State}}',task.name]));
  // Docker writes the two log streams to separate descriptors.
  const logs=await exec('docker',['logs','--tail','100',task.name],{timeout:10000,maxBuffer:512*1024,windowsHide:true});
  const output=(logs.stdout+'\n'+logs.stderr).slice(-16000).replace(/(Bearer\s+|(?:password|token|secret|api_key)\s*[:=]\s*)[^\s,;]+/gi,'$1[redacted]');
  return JSON.stringify({process_id:task.id,status:state.Status,exitCode:state.Running?null:state.ExitCode,output});
 }
 if(tasks.size>=4)throw Error('Four managed processes are already retained. Stop one first.');
 if(typeof a.command!=='string'||!a.command.trim()||a.command.length>10000)throw Error('Invalid process command.');
 await docker(['image','inspect','--format','{{.Id}}',image]);
 const id=randomUUID(),name='mokel-'+id,folder=await fs.mkdtemp(path.join(os.tmpdir(),'mokel-run-'));
 const task={id,name,root,folder};
 tasks.set(id,task);
 try{
  const source=path.join(folder,'project');await fs.mkdir(source,{mode:0o755});await snapshot(root,source);
  await docker(['run','-d','--pull=never','--name',name,'--network','none','--read-only','--cap-drop','ALL','--security-opt','no-new-privileges','--pids-limit','80','--memory','256m','--cpus','1','--user','65534:65534','--tmpfs','/tmp:rw,nosuid,nodev,size=64m','--log-driver','local','--log-opt','max-size=128k','--log-opt','max-file=1','--log-opt','compress=false','--mount','type=bind,source='+source+',target=/source,readonly','-w','/tmp',image,'timeout','-k','5','300','sh','-c','cp -R /source/. /tmp/ && exec sh -c "$1"','mokel',a.command]);
  task.timer=setTimeout(()=>void dispose(task).catch(()=>{}),600000);task.timer.unref();
  return JSON.stringify({process_id:id,timeoutSeconds:300,image});
 }catch(error){
  await docker(['rm','-f',name]).catch(()=>{});
  tasks.delete(id);await fs.rm(folder,{recursive:true,force:true,maxRetries:3});throw error;
 }
}
