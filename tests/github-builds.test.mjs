import test from 'node:test';
import assert from 'node:assert/strict';
import {GitHubWorkspace} from '../lib/github-workspace.mjs';
import {parseActions} from '../lib/providers.mjs';
import {readJsonResponse} from '../dist/read-json.js';

const c={repo:'demo/sample',branch:'feature',accountId:1,workspace:'github://demo/sample?branch=feature'};
test('approved dispatch correlates retries, run inspection and artifacts',async()=>{
 const calls=[];
 const g=new GitHubWorkspace({state:{accountId:1,token:'fixture'},save(){},fetcher:async(url,o)=>{
  calls.push([url,o.method]);
  if(url.endsWith('/dispatches'))return Response.json({workflow_run_id:42,html_url:'https://github.com/demo/sample/actions/runs/42'});
  if(url.endsWith('/42'))return Response.json({id:42,head_sha:'verified-commit',head_branch:'feature',head_repository:{full_name:'demo/sample'},status:'completed',conclusion:'failure',html_url:'https://github.com/demo/sample/actions/runs/42'});
  if(url.includes('/jobs?'))return Response.json({jobs:[{name:'build',steps:[{name:'compile',conclusion:'failure'}]}]});
  return Response.json({artifacts:[{name:'compiler-log',id:12}]});
 }});
 const action=parseActions('[{"type":"run_workflow","workflow":"android.yml"}]').actions[0];
 const input={executionId:'approved-1',action};
 const first=await g.execute(c,input);
 assert.equal(JSON.parse(first.output).run_id,'42');
 assert.equal((await g.execute(c,input)).replayed,true);
 const report=JSON.parse((await g.execute(c,{action:{type:'inspect_run',run_id:'42'}})).output);
 assert.deepEqual(report.jobs[0].failedSteps,['compile']);assert.equal(report.conclusion,'failure');assert.match(report.artifacts[0].url,/runs\/42\/artifacts\/12$/);
 assert.equal(calls.filter(([url])=>url.endsWith('dispatches')).length,1);
 await assert.rejects(g.execute({...c,branch:'main'},{action:{type:'inspect_run',run_id:'42'}}),/another branch/);
});
test('unexpected HTML includes operation, status and media type without the body',async()=>{
 await assert.rejects(readJsonResponse(new Response('<html>sensitive detail</html>',{status:502,headers:{'Content-Type':'text/html'}}),'POST /execute'),{message:'POST /execute returned text/html (HTTP 502); expected JSON.'});
});
