import { spawn, execFile } from 'node:child_process';
import { createInterface } from 'node:readline';
import { homedir } from 'node:os';
import path from 'node:path';
import { once } from 'node:events';

const dialog = (script,args) => new Promise((resolve,reject) => {
  execFile('/usr/bin/osascript',['-e',script,...args],(error,stdout) => error?reject(error):resolve(stdout.trim()));
});
const child = spawn(process.execPath,['companion.mjs'],{stdio:['ignore','pipe','inherit'],env:{
  ...process.env,MOKEL_COMPANION_WORKSPACE:path.join(homedir(),'Mokel Workspace'),
  MOKEL_COMPANION_DATA_DIR:path.join(homedir(),'Library/Application Support/Mokel R1 Companion/recovery')
}});
const exited=once(child,'exit');
process.on('exit',()=>child.kill());
for (const signal of ['SIGTERM','SIGINT','SIGHUP']) process.on(signal,()=>{child.kill();process.exit(0)});
let token;
const lines=createInterface({input:child.stdout});
for await(const line of lines){
  if(line.startsWith('Token: ')){token=line.slice(7);break}
}
if(!token){
  await dialog('display alert "Mokel R1 Companion could not start" message "If a Companion is already open, use its token. Otherwise check whether port 7821 is available."',[]);
}else{
  const script='on run argv\nset t to item 1 of argv\nrepeat\nset b to button returned of (display dialog "Paste this token into Mokel to connect your Mac." default answer t with title "Mokel R1 Companion" buttons {"Stop Companion","Copy token"} default button "Copy token")\nif b is "Stop Companion" then exit repeat\nset the clipboard to t\nend repeat\nend run';
  try{await Promise.race([dialog(script,[token]),exited])}finally{child.kill()}
}
