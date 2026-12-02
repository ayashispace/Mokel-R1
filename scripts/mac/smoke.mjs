import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {once} from 'node:events';
const child=spawn(process.execPath,['companion.mjs'],{stdio:['ignore','pipe','inherit']});
const exited=once(child,'exit');
const timer=setTimeout(()=>child.kill(),15000);
try{
  let token;
  for await(const line of createInterface({input:child.stdout})){
    if(line.startsWith('Token: ')){token=line.slice(7);break}
  }
  assert.ok(token);
  const headers={authorization:'Bearer '+token,'content-type':'application/json'};
  const status=await (await fetch('http://127.0.0.1:7821/status',{headers})).json();
  assert.equal(status.platform,'darwin');
  const response=await fetch('http://127.0.0.1:7821/execute',{method:'POST',headers,body:JSON.stringify({action:{type:'run_command',command:'printf mokel-mac-ready'}})});
  assert.equal(response.status,200);
  assert.match((await response.json()).output,/mokel-mac-ready/);
}finally{clearTimeout(timer);child.kill();await exited}
