import {spawn} from 'node:child_process';
import {mkdir,writeFile,mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';

const dir=await mkdtemp(path.join(tmpdir(),'mokel-browser-'));
const children=[];
const output='smoke-output';
await mkdir(output,{recursive:true});
function start(exe,args,env){
 const child=spawn(exe,args,{env:{...process.env,...env},stdio:['ignore','pipe','pipe']});
 children.push(child);
 child.on('error',e=>{child.startError=e;});
 let log='';
 for(const stream of [child.stdout,child.stderr])stream.on('data',chunk=>{log=(log+chunk).slice(-16000);});
 child.log=()=>log;
 return child;
}
async function ready(url,child){
 for(let i=0;i<100;i++){
  if(child.startError||child.exitCode!==null)throw Error('Startup failed: '+(child.startError||child.log()));
  try{if((await fetch(url,{signal:AbortSignal.timeout(1500)})).ok)return;}catch{}
  await delay(200);
 }
 throw Error('Timed out waiting for '+url);
}
const driver='http://127.0.0.1:9515';
let session;
async function wd(method,route,body){
 const r=await fetch(driver+route,{method,headers:{'Content-Type':'application/json'},body:body&&JSON.stringify(body),signal:AbortSignal.timeout(20000)});
 const {value}=await r.json();
 if(!r.ok)throw Error(value.message);
 return value;
}
try{
 const app=start(process.execPath,['server.mjs'],{PORT:'4178',MOKEL_DATA_DIR:dir});
 await ready('http://localhost:4178/healthz',app);
 const chrome=start('chromedriver',['--port=9515']);
 await ready(driver+'/status',chrome);
 session=(await wd('POST','/session',{capabilities:{alwaysMatch:{browserName:'chrome','goog:chromeOptions':{args:['--headless=new','--disable-dev-shm-usage']}}}})).sessionId;
 const route='/session/'+session;
 await wd('POST',route+'/url',{url:'http://localhost:4178/'});
 const element=await wd('POST',route+'/element',{using:'css selector',value:'#message-input'});
 await wd('POST',route+'/element/'+Object.values(element)[0]+'/value',{text:'Mokel browser check'});
 assert.equal(await wd('POST',route+'/execute/sync',{script:"return document.querySelector('#message-input').value",args:[]}),'Mokel browser check');
 await writeFile(output+'/workspace.png',Buffer.from(await wd('GET',route+'/screenshot'),'base64'));
 console.log('Browser input and screenshot verified for '+(process.env.GITHUB_SHA||'local checkout'));
}finally{
 if(session)await wd('DELETE','/session/'+session).catch(()=>{});
 for(const [idx,child] of children.entries()){
  child.kill();await writeFile(output+'/process-'+idx+'.log',child.log().replace(/Bearer\s+\S+/gi,'Bearer [redacted]'));
 }
 await rm(dir,{recursive:true,force:true,maxRetries:3});
}
