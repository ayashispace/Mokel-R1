export async function readJsonResponse(response, operation){
 try{return await response.json();}
 catch{
  const type=response.headers.get('content-type')?.split(';')[0]||'unknown content type';
  throw Error(operation+' returned '+type+' (HTTP '+response.status+'); expected JSON.');
 }
}
