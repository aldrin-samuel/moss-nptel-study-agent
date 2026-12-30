import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { createApp } from '../src/server.mjs';

const app=createApp();if(!app.provider.configured)throw new Error('Set MOSS_PROJECT_ID and MOSS_PROJECT_KEY before live smoke');
await app.provider.warm(AbortSignal.timeout(10000));
app.server.listen(0,'127.0.0.1');await once(app.server,'listening');
const base=`http://127.0.0.1:${app.server.address().port}`;
const request=(path,method='GET',data,cookie)=>fetch(base+path,{method,headers:{...(data?{'Content-Type':'application/json'}:{}),...(cookie?{Cookie:cookie}:{})},body:data?JSON.stringify(data):undefined});
try{
  const made=await request('/api/sessions','POST',{}),{session}=await made.json(),cookie=made.headers.get('set-cookie').split(';')[0];
  const transcript=readFileSync(new URL('../sample/example.vtt',import.meta.url),'utf8');
  const imported=await request(`/api/sessions/${session}/lectures`,'POST',{courseTitle:'Synthetic demo',lectureTitle:'Binary search',format:'vtt',transcript},cookie);
  if(!imported.ok)throw new Error(`Import failed: ${await imported.text()}`);
  await request(`/api/sessions/${session}/notes`,'POST',{text:'I learn better from concise examples.'},cookie);
  const started=performance.now(),response=await request(`/api/sessions/${session}/ask`,'POST',{question:'Why does binary search have logarithmic complexity?'},cookie);
  if(!response.ok)throw new Error(`Answer failed: ${await response.text()}`);
  const decoder=new TextDecoder();let buffer='',first=null,answer='',done;
  for await(const chunk of response.body){buffer+=decoder.decode(chunk,{stream:true});let index;while((index=buffer.indexOf('\n\n'))>=0){const frame=buffer.slice(0,index);buffer=buffer.slice(index+2);if(!frame.startsWith('data: '))continue;const event=JSON.parse(frame.slice(6));if(event.type==='delta'){first??=performance.now()-started;answer+=event.text;}if(event.type==='done')done=event;if(event.type==='error')throw new Error(event.message);}}
  if(!done||!done.sources.length)throw new Error('No grounded answer completed');
  const next=await request('/api/sessions','POST',{},cookie),nextSession=(await next.json()).session;
  const nextState=await (await request(`/api/sessions/${nextSession}`,'GET',null,cookie)).json();
  console.log(JSON.stringify({clientFirstTextMs:Number(first.toFixed(2)),serverFirstTextMs:done.metrics.serverTtftMs,localRetrievalMs:done.metrics.retrievalMs,sourceCount:done.sources.length,noteRemembered:nextState.notes.length===1,answer},null,2));
}finally{await new Promise(resolve=>app.server.close(resolve));app.store.close();}
