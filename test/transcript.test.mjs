import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseTranscript, chunkCues, sourceUrl, stamp } from '../src/transcript.mjs';
import { Store } from '../src/store.mjs';
import { randomUUID } from 'node:crypto';

const sample=readFileSync(new URL('../sample/example.vtt',import.meta.url),'utf8');
test('imports timed VTT, JSON, SRT and NPTEL-style timestamped lines',()=>{
  const vtt=parseTranscript(sample,'vtt');assert.equal(vtt.length,6);assert.equal(vtt[1].start,7);
  assert.ok(chunkCues(vtt,{maxChars:120}).length>1);
  assert.equal(parseTranscript('1\n00:00:01,000 --> 00:00:03,000\nFirst\n\n2\n00:00:03,000 --> 00:00:05,000\nSecond','srt').length,2);
  assert.equal(parseTranscript(JSON.stringify([{start:10,text:'First'},{start:15,text:'Second'}]),'json')[0].end,15);
  assert.equal(parseTranscript('0:10 First point\n0:20 Second point','txt')[1].start,20);
  assert.equal(stamp(70),'1:10');
  const link=sourceUrl({videoUrl:'https://www.youtube.com/watch?v=example',lectureUrl:null},70);
  assert.equal(new URL(link.url).searchParams.get('t'),'70');assert.equal(link.seekable,true);
  assert.equal(sourceUrl({videoUrl:null,lectureUrl:'https://nptel.ac.in/courses/1'},70).seekable,false);
});

test('search finds timestamped chunks only in the importing learner profile',()=>{
  const store=new Store();try{
    const profile=randomUUID(),other=randomUUID();store.newSession(profile);store.newSession(other);
    const first=store.importLecture(profile,{courseTitle:'Algorithms',lectureTitle:'Binary search'},sample,'vtt');
    assert.equal(first.duplicate,false);assert.equal(store.importLecture(profile,{courseTitle:'Algorithms',lectureTitle:'Binary search'},sample,'vtt').duplicate,true);
    const hits=store.search(profile,'Why does binary search have logarithmic time?');assert.ok(hits.length>0);assert.ok(hits.some(h=>h.text.includes('logarithmic')));
    assert.equal(store.search(other,'binary search').length,0);
    assert.equal(store.search(profile,'thermodynamics').length,0);
  }finally{store.close();}
});
