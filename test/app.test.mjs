import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { createApp } from '../src/server.mjs';

const sample=readFileSync(new URL('../sample/example.vtt',import.meta.url),'utf8');
async function events(body){const decoder=new TextDecoder();let text='';for await(const chunk of body)text+=decoder.decode(chunk,{stream:true});return text.trim().split(/\n\n/).map(frame=>JSON.parse(frame.slice(6)));}

test('HTTP study flow imports a lecture, answers with time sources, and recalls a learner note in a new session',async t=>{
  const observed=[];
  const provider={configured:true,model:'moss/fastlane-1',async *answer(input){observed.push(input);yield {type:'delta',text:'The list is halved each time [S1].',providerElapsed:12};yield {type:'done',usage:{},transport:{connectionReused:true},requestId:'test-id'};}};
  const app=createApp({provider});app.server.listen(0,'127.0.0.1');await once(app.server,'listening');t.after(()=>{app.server.close();app.store.close();});
  const base=`http://127.0.0.1:${app.server.address().port}`;
  const send=(path,method='GET',data,cookie)=>fetch(base+path,{method,headers:{...(data?{'Content-Type':'application/json'}:{}),...(cookie?{Cookie:cookie}:{})},body:data?JSON.stringify(data):undefined});
  const created=await send('/api/sessions','POST',{}),sid=(await created.json()).session,cookie=created.headers.get('set-cookie').split(';')[0];
  assert.equal((await send(`/api/sessions/${sid}/lectures`,'POST',{courseTitle:'Algorithms',lectureTitle:'Binary search',format:'vtt',transcript:sample,videoUrl:'https://www.youtube.com/watch?v=demo'},cookie)).status,201);
  assert.equal((await send(`/api/sessions/${sid}/notes`,'POST',{text:'I struggle with complexity analysis.'},cookie)).status,201);
  const reply=await send(`/api/sessions/${sid}/ask`,'POST',{question:'Why is binary search logarithmic?'},cookie),frames=await events(reply.body),done=frames.find(x=>x.type==='done');
  assert.match(frames.filter(x=>x.type==='delta').map(x=>x.text).join(''),/halved/);
  assert.ok(done.sources.length>0);assert.equal(done.metrics.modelUsed,true);
  assert.match(done.sources[0].url,/t=\d+/);assert.equal(observed[0].notes[0].text,'I struggle with complexity analysis.');
  const next=await send('/api/sessions','POST',{},cookie),nextId=(await next.json()).session;
  const restored=await (await send(`/api/sessions/${nextId}`,'GET',null,cookie)).json();assert.equal(restored.notes.length,1);assert.equal(restored.lectures.length,1);
  assert.equal((await send(`/api/sessions/${nextId}`)).status,404);
  const absent=await send(`/api/sessions/${nextId}/ask`,'POST',{question:'Explain thermodynamics'},cookie),noHits=(await events(absent.body)).find(x=>x.type==='done');assert.equal(noHits.metrics.modelUsed,false);assert.equal(observed.length,1);
});
