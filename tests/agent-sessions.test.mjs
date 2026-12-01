import test from 'node:test';
import assert from 'node:assert/strict';
import {AgentSessions} from '../lib/agent-sessions.mjs';

const origin='chrome-extension://sessions';
function fixture(t){
 let time=0;
 const sessions=new AgentSessions({now:()=>time,timeout:1000,ttl:100,grace:5});
 t.after(()=>{for(const thread of sessions.entries.keys())sessions.disconnect(thread);});
 const connect=(thread,path=thread)=>{
  const url='https://chatgpt.com/c/'+path;
  const {pairing}=sessions.pair({thread,site:'chatgpt',url});
  return sessions.claim(pairing.code,url,origin);
 };
 return {sessions,connect,time:value=>time=value};
}

test('two chat connections deliver simultaneous requests and replies only to their own chat',async t=>{
 const {sessions,connect}=fixture(t),a=connect('chat-a'),b=connect('chat-b');
 assert.equal(a.thread,'chat-a');assert.equal(b.thread,'chat-b');
 assert.equal(sessions.status('chat-a').connection.id,a.connectionId);
 assert.equal(sessions.status('chat-b').connection.id,b.connectionId);
 const one=sessions.authorize(a.token,origin),two=sessions.authorize(b.token,origin);
 assert.equal(one.thread,'chat-a');assert.equal(two.thread,'chat-b');
 const resultA=sessions.send({thread:'chat-a',connectionId:a.connectionId,text:'Only for chat A'});
 const resultB=sessions.send({thread:'chat-b',connectionId:b.connectionId,text:'Only for chat B'});
 const [{job:jobA},{job:jobB}]=await Promise.all([one.bridge.pull(),two.bridge.pull()]);
 assert.equal(jobA.text,'Only for chat A');assert.equal(jobB.text,'Only for chat B');
 assert.equal(jobA.url,a.target.url);assert.equal(jobB.url,b.target.url);
 assert.notEqual(jobA.id,jobB.id);
 assert.throws(()=>one.bridge.complete({id:jobB.id,text:'Wrong chat'}),/no longer active/);
 two.bridge.complete({id:jobB.id,text:'B finished first'});
 assert.equal(await resultB,'B finished first');
 assert.equal(sessions.status('chat-a').connection.busy,true);
 assert.equal(sessions.status('chat-b').connection.busy,false);
 one.bridge.complete({id:jobA.id,text:'A finished second'});
 assert.equal(await resultA,'A finished second');
 assert.doesNotMatch(JSON.stringify(sessions.status('chat-a')),/token|Only for chat|finished/);
});

test('disconnecting and reconnecting one chat preserves another chat and its in-flight reply',async t=>{
 const {sessions,connect}=fixture(t),a=connect('chat-a'),b=connect('chat-b');
 const bridgeB=sessions.authorize(b.token,origin).bridge;
 const reply=sessions.send({thread:'chat-b',connectionId:b.connectionId,text:'Keep working'});
 const {job}=await bridgeB.pull();
 const waitingA=sessions.authorize(a.token,origin).bridge.pull();
 sessions.disconnect('chat-a');
 assert.deepEqual(await waitingA,{job:null,disconnected:true});
 assert.throws(()=>sessions.authorize(a.token,origin),/Reconnect/);
 const replacement=connect('chat-a','replacement');
 assert.notEqual(replacement.connectionId,a.connectionId);
 assert.equal(sessions.status('chat-b').connection.id,b.connectionId);
 assert.equal(sessions.status('chat-b').connection.busy,true);
 bridgeB.complete({id:job.id,text:'Still the same request'});
 assert.equal(await reply,'Still the same request');
});

test('a connection ID, token or claim cannot be used for another chat or extension',t=>{
 const {sessions,connect}=fixture(t),a=connect('chat-a'),b=connect('chat-b');
 for(const input of [
  {thread:'chat-a',connectionId:b.connectionId},
  {thread:'chat-b',connectionId:a.connectionId},
  {thread:'missing',connectionId:a.connectionId}
 ])assert.throws(()=>sessions.send({...input,text:'Do not route this'}),/reconnect|Connect a website/);
 assert.throws(()=>sessions.authorize(a.token,'chrome-extension://other'),/Reconnect/);
 assert.throws(()=>sessions.authorize('unknown',origin),/Reconnect/);
 assert.throws(()=>sessions.pair({thread:'',site:'chatgpt',url:a.target.url}),/Open a Mokel R1 chat/);
 assert.throws(()=>sessions.claim('unknown',a.target.url,origin),/invalid or expired/);
 assert.equal(sessions.status('chat-a').connection.busy,false);
 assert.equal(sessions.status('chat-b').connection.busy,false);
});

test('the exact website conversation cannot be paired to two chats, including URL fragments',t=>{
 const {sessions,connect}=fixture(t),a=connect('chat-a','shared');
 const {pairing}=sessions.pair({thread:'chat-b',site:'chatgpt',url:a.target.url});
 assert.throws(()=>sessions.claim(pairing.code,a.target.url,origin),/already connected to another Mokel R1 chat/);
 assert.throws(()=>sessions.claim(pairing.code,a.target.url+'#message',origin),/already connected to another Mokel R1 chat/);
 assert.equal(sessions.status('chat-a').connection.id,a.connectionId);
 assert.equal(sessions.status('chat-b').connected,false);
});

test('page presence retains background chats and releases both only after the page leaves',t=>{
 const {sessions,connect,time}=fixture(t);connect('foreground');connect('background');
 const threads=['foreground','background'];
 const initial=sessions.presence({clientId:'page',threads,active:true});
 assert.deepEqual(initial.agents.map(a=>[a.thread,a.connected]),[['foreground',true],['background',true]]);
 time(90);sessions.presence({clientId:'page',threads,active:true});
 time(110);sessions.sweep();
 assert.equal(sessions.status('foreground').connected,true);
 assert.equal(sessions.status('background').connected,true);
 sessions.presence({clientId:'page',threads,active:false});
 time(114);sessions.sweep();assert.equal(sessions.status('background').connected,true);
 time(115);sessions.sweep();
 assert.equal(sessions.status('foreground').connection,null);
 assert.equal(sessions.status('background').connection,null);
});

test('one app page leaving cannot release another page’s chat connection',t=>{
 const {sessions,connect,time}=fixture(t);connect('first');connect('second');
 sessions.presence({clientId:'page-a',threads:['first'],active:true});
 sessions.presence({clientId:'page-b',threads:['second'],active:true});
 sessions.presence({clientId:'page-a',threads:['first'],active:false});
 time(5);sessions.sweep();
 assert.equal(sessions.status('first').connection,null);
 assert.equal(sessions.status('second').connected,true);
 assert.throws(()=>sessions.presence({clientId:'page-b',threads:['second',null],active:true}),/Open a Mokel R1 chat/);
 assert.equal(sessions.status('second').connected,true);
});

test('Gemini adopts its first conversation URL once, without accepting another conversation or sign-in redirect',t=>{
 const {sessions}=fixture(t);const {pairing}=sessions.pair({thread:'gemini',site:'custom',url:'https://gemini.google.com/app',presentation:'external'});sessions.claim(pairing.code,'https://gemini.google.com/app',origin);
 assert.throws(()=>sessions.nativeLocation('gemini','https://accounts.google.com/'),/changed/);
 assert.throws(()=>sessions.nativeLocation('gemini','https://gemini.google.com/settings'),/changed/);
 assert.equal(sessions.nativeLocation('gemini','https://gemini.google.com/app/ad7d6eda36168c70').url,'https://gemini.google.com/app/ad7d6eda36168c70');
 assert.throws(()=>sessions.nativeLocation('gemini','https://gemini.google.com/app/5260ffad337ddc33'),/changed/);
});

test('Copilot redirects are canonicalized and its first conversation is adopted only once',t=>{
 const {sessions}=fixture(t);const {pairing}=sessions.pair({thread:'copilot',site:'custom',url:'https://copilot.microsoft.com/',presentation:'external'});assert.equal(pairing.target.url,'https://copilot.com/chat');sessions.claim(pairing.code,'https://copilot.com/chat',origin);
 assert.equal(sessions.nativeLocation('copilot','https://copilot.com/chat/conversation/28f020d8-116f-4169-8bdf-62f90754df3f').url,'https://copilot.com/chat/conversation/28f020d8-116f-4169-8bdf-62f90754df3f');
 assert.throws(()=>sessions.nativeLocation('copilot','https://copilot.com/chat/conversation/9b8e3926-6f35-4e89-9e42-68b10f44db9c'),/changed/);
});

test('DeepSeek adopts the first conversation from its new-chat page only once',t=>{
 const {sessions}=fixture(t);
 const start='https://chat.deepseek.com/a/chat';
 const first=start+'/s/28f020d8-116f-4169-8bdf-62f90754df3f';
 const {pairing}=sessions.pair({thread:'deepseek',site:'custom',url:start,presentation:'external'});
 sessions.claim(pairing.code,start,origin);
 assert.throws(()=>sessions.nativeLocation('deepseek',start+'/settings'),/changed/);
 assert.equal(sessions.nativeLocation('deepseek',first).url,first);
 assert.throws(()=>sessions.nativeLocation('deepseek',start+'/s/9b8e3926-6f35-4e89-9e42-68b10f44db9c'),/changed/);
});

test('Perplexity session URLs adopt their first search thread once',t=>{
 const {sessions}=fixture(t);
 const start='https://www.perplexity.ai/session/new-session';
 const {pairing}=sessions.pair({thread:'perplexity',site:'custom',url:start,presentation:'external'});
 sessions.claim(pairing.code,start,origin);
 assert.throws(()=>sessions.nativeLocation('perplexity','https://www.perplexity.ai/settings'),/changed/);
 assert.equal(sessions.nativeLocation('perplexity','https://www.perplexity.ai/search/first-thread').url,'https://www.perplexity.ai/search/first-thread');
 assert.throws(()=>sessions.nativeLocation('perplexity','https://www.perplexity.ai/search/another-thread'),/changed/);
});

test('ChatGPT adopts a saved URL from its provisional first-turn URL only once',t=>{
 const {sessions}=fixture(t);
 const root='https://chatgpt.com/';
 const {pairing}=sessions.pair({thread:'chatgpt',site:'custom',url:root,presentation:'external'});
 sessions.claim(pairing.code,root,origin);
 const temporary=root+'c/local-chatgpt%3A45fd98a6-a02f-410a-8356-10b005d44113';
 const saved=root+'c/6afde836-f448-83ea-b2eb-8540a6fbf7d9';
 assert.equal(sessions.nativeLocation('chatgpt',temporary).url,temporary);
 assert.throws(()=>sessions.nativeLocation('chatgpt','https://elsewhere.example/'),/changed/);
 assert.equal(sessions.nativeLocation('chatgpt',saved).url,saved);
 const connection=sessions.status('chatgpt').connection.id;
 assert.throws(()=>sessions.nativeLocation('chatgpt',root+'c/39998c98-7a89-40fa-9410-c1fa82c58484'),error=>error.code===409);
 assert.equal(sessions.nativeLocation('chatgpt',saved).url,saved);
 assert.equal(sessions.status('chatgpt').connection.id,connection);
});

test('Perplexity one-tap landing adopts one saved session and rejects another',t=>{
 const {sessions}=fixture(t), start='https://www.perplexity.ai/?login-new=false&login-source=oneTapHome';
 const {pairing}=sessions.pair({thread:'perplexity-login',site:'custom',url:start,presentation:'external'});
 sessions.claim(pairing.code,start,origin);
 const saved='https://www.perplexity.ai/session/4c39f0e5-3506-4eba-a9d2-97534f75ceda';
 assert.equal(sessions.nativeLocation('perplexity-login',saved).url,saved);
 assert.throws(()=>sessions.nativeLocation('perplexity-login','https://www.perplexity.ai/session/4c39f0e5-3506-4eba-a9d2-97534f75cedb'),/changed/);
});

test('a returning page keeps the same website connection and does not announce an automatic disconnect',t=>{
 let now=0;
 const sessions=new AgentSessions({now:()=>now});
 const url='https://chatgpt.com/c/reload-test';
 const connect=()=>{const {pairing}=sessions.pair({thread:'reload',site:'chatgpt',url,presentation:'external'});return sessions.claim(pairing.code,url,origin);};
 const first=connect();
 const presence=(clientId,active)=>sessions.presence({clientId,threads:['reload'],active});
 presence('old',true);presence('old',false);
 now=30000;sessions.sweep();
 assert.equal(presence('new',true).agents[0].connection.id,first.connectionId);
 assert.equal(sessions.authorize(first.token,origin).thread,'reload');
 presence('new',false);
 now=120000;sessions.sweep();
 assert.equal(sessions.disconnected(first.token,origin),true);
 assert.equal(sessions.shouldNotifyDisconnect(first.token,origin),false);
 const second=connect();sessions.disconnect('reload',{notifyWebsite:true});
 assert.equal(sessions.shouldNotifyDisconnect(second.token,origin),true);
 assert.equal(sessions.shouldNotifyDisconnect(second.token,'chrome-extension://other'),false);
});
