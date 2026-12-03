import crypto from 'node:crypto';

const files = /^[\w.-]+\.ya?ml$/i;
const branches = /^(?![./-])(?!.*(?:\.\.|\/\/|@\{|\.lock(?:\/|$)))[A-Za-z0-9._/-]{1,150}(?<![./])$/;
export const githubBuildFields = {
 list_workflows: [], run_workflow: ['workflow'], inspect_run: ['run_id'],
 create_branch: ['branch'], propose_pull_request: ['base_branch','title']
};
export const githubBuildGuide = 'Use list_workflows to discover workflows. run_workflow takes workflow (filename), runs on the selected branch and returns a run_id. inspect_run takes run_id as a string and returns the actual status, jobs and artifact links. Poll that exact run until completed. create_branch takes branch and forks the selected branch; select the new workspace branch before editing. propose_pull_request takes base_branch and title and opens a draft PR from the selected branch.';

export async function executeGitHubBuild(g,c,input,check){
 const a=input.action, base=g.base(c.repo), route=base+'/actions';
 const version={'X-GitHub-Api-Version':'2026-03-10'};
 if(a.type==='list_workflows'){
  const data=await g.request(route+'/workflows?per_page=100');
  return {output:JSON.stringify(data.workflows.map(w=>({name:w.name,path:w.path,state:w.state})))};
 }
 if(a.type==='inspect_run'){
  if(!/^[1-9]\d{0,18}$/.test(a.run_id))throw Error('Use the numeric run ID returned by GitHub.');
  const path=route+'/runs/'+a.run_id;
  const run=await g.request(path);
  if(run.head_branch!==c.branch||run.head_repository?.full_name?.toLowerCase()!==c.repo.toLowerCase())throw Error('This run belongs to another branch or repository.');
  const [jobs,assets]=await Promise.all([g.request(path+'/jobs?per_page=100'),g.request(path+'/artifacts?per_page=100')]);
  return {output:JSON.stringify({id:run.id,commit:run.head_sha,status:run.status,conclusion:run.conclusion,url:run.html_url,
   jobs:jobs.jobs.map(j=>({name:j.name,status:j.status,conclusion:j.conclusion,logs:j.html_url,failedSteps:j.steps?.filter(s=>s.conclusion==='failure').map(s=>s.name)})),
   artifacts:assets.artifacts.map(f=>({name:f.name,expired:f.expired,url:run.html_url+'/artifacts/'+f.id}))})};
 }
 if(!input.executionId)throw Error('Missing approval request ID.');
 let endpoint,body;
 if(a.type==='run_workflow'){
  if(!files.test(a.workflow))throw Error('Choose a workflow filename from the repository.');
  endpoint=route+'/workflows/'+encodeURIComponent(a.workflow)+'/dispatches';body={ref:c.branch};
 }else if(a.type==='create_branch'){
  if(!branches.test(a.branch)||a.branch===c.branch)throw Error('Choose a new branch name.');
  const source=await g.request(base+'/branches/'+encodeURIComponent(c.branch));
  endpoint=base+'/git/refs';body={ref:'refs/heads/'+a.branch,sha:source.commit.sha};
 }else{
  if(!branches.test(a.base_branch)||a.base_branch===c.branch||!a.title?.trim())throw Error('Choose a different base branch and a pull request title.');
  endpoint=base+'/pulls';body={title:a.title,head:c.branch,base:a.base_branch,draft:true};
 }
 check();
 if(!g.state.token||g.state.accountId!==c.accountId)throw Error('GitHub authorization changed.');
 const key=crypto.createHash('sha256').update(JSON.stringify([c.accountId,c.repo,c.branch,input.executionId])).digest('hex');
 const signature=JSON.stringify(a);
 g.state.receipts??={};
 const prior=g.state.receipts[key];
 if(prior){
  if(prior.signature!==signature)throw Error('Approval request was reused for a different operation.');
  if(prior.result)return {...prior.result,replayed:true};
  throw Error('The outcome of this request is uncertain. Inspect GitHub before submitting a new request.');
 }
 g.state.receipts[key]={signature};g.save();
 const response=await g.request(endpoint,{method:'POST',headers:version,body:JSON.stringify(body)});
 if(a.type==='run_workflow'&&!Number.isSafeInteger(response.workflow_run_id))throw Error('GitHub did not confirm a run ID. Inspect Actions before retrying.');
 const result={output:JSON.stringify(a.type==='run_workflow'?{run_id:String(response.workflow_run_id),url:response.html_url,status:'dispatched'}:
  a.type==='create_branch'?{branch:a.branch,commit:response.object.sha}:{number:response.number,url:response.html_url,draft:response.draft})};
 g.state.receipts[key]={signature,result};g.save();
 return result;
}
