const timePattern=/^(?:(\d+):)?(\d{1,2}):(\d{2})(?:[.,](\d{1,3}))?$/;

export function seconds(value){
  if(typeof value==='number'&&Number.isFinite(value)&&value>=0)return value;
  if(typeof value!=='string')throw new Error('Invalid transcript timestamp');
  const match=timePattern.exec(value.trim());if(!match)throw new Error(`Invalid transcript timestamp: ${value.slice(0,30)}`);
  return Number(match[1]||0)*3600+Number(match[2])*60+Number(match[3])+Number((match[4]||'').padEnd(3,'0')||0)/1000;
}
export function stamp(value){const n=Math.floor(value),h=Math.floor(n/3600),m=Math.floor(n%3600/60),s=n%60;return h?`${h}:${String(m).padStart(2,'0')}:${String(s).padStart(2,'0')}`:`${m}:${String(s).padStart(2,'0')}`;}
function clean(text){return String(text||'').replace(/<[^>]*>/g,'').replace(/&(?:amp|lt|gt|quot);/g,x=>({'&amp;':'&','&lt;':'<','&gt;':'>','&quot;':'"'})[x]).replace(/\s+/g,' ').trim();}
function timedText(input){
  const blocks=input.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n').split(/\n\s*\n/);
  const cues=[];
  for(const block of blocks){const lines=block.trim().split('\n'),index=lines.findIndex(line=>line.includes('-->'));if(index<0)continue;
    const match=/^\s*(\d{1,2}:\d{2}(?::\d{2})?[.,]\d{1,3}|\d{1,2}:\d{2}(?::\d{2})?)\s*-->\s*(\d{1,2}:\d{2}(?::\d{2})?[.,]\d{1,3}|\d{1,2}:\d{2}(?::\d{2})?)/.exec(lines[index]);
    if(match)cues.push({start:seconds(match[1]),end:seconds(match[2]),text:clean(lines.slice(index+1).join(' '))});
  }
  return cues;
}
function markedLines(input){return input.replace(/\r\n?/g,'\n').split('\n').map(line=>/^\s*((?:\d+:)?\d{1,2}:\d{2}(?:[.,]\d{1,3})?)\s+(.+)$/.exec(line)).filter(Boolean).map(match=>({start:seconds(match[1]),text:clean(match[2])}));}
export function parseTranscript(input,format){
  if(typeof input!=='string'||!input.trim()||Buffer.byteLength(input)>2_000_000)throw new Error('Transcript must be 1 byte to 2 MB');
  let cues;
  if(format==='json'){
    let parsed;try{parsed=JSON.parse(input);}catch{throw new Error('Invalid transcript JSON');}
    const rows=Array.isArray(parsed)?parsed:parsed?.segments;
    if(!Array.isArray(rows))throw new Error('JSON needs a segments array');
    cues=rows.map(row=>({start:seconds(row.start),end:row.end==null?null:seconds(row.end),text:clean(row.text)}));
  }else if(format==='vtt'||format==='srt')cues=timedText(input);
  else if(format==='txt')cues=markedLines(input);
  else throw new Error('Choose JSON, VTT, SRT, or timestamped TXT');
  cues=cues.filter(c=>c.text).sort((a,b)=>a.start-b.start);
  if(cues.length<2||cues.length>5000)throw new Error('Transcript needs 2–5,000 timed text segments');
  for(let i=0;i<cues.length;i++){
    const cue=cues[i];cue.end??=Math.max(cue.start+1,Math.min(cue.start+12,cues[i+1]?.start??cue.start+12));
    if(cue.end<=cue.start||cue.end-cue.start>180||cue.text.length>2000)throw new Error('Invalid transcript segment length or duration');
  }
  return cues;
}
export function chunkCues(cues,{maxChars=500,maxSeconds=35}={}){
  const chunks=[];let i=0;
  while(i<cues.length){let j=i,chars=0;
    while(j<cues.length){const cue=cues[j];if(j>i&&(chars+cue.text.length>maxChars||cue.end-cues[i].start>maxSeconds))break;chars+=cue.text.length+1;j++;}
    const group=cues.slice(i,j);chunks.push({start:group[0].start,end:group.at(-1).end,text:group.map(c=>c.text).join(' ')});
    i=j>i+1?j-1:j;
  }
  return chunks;
}
export function sourceUrl(lecture,at){
  const value=lecture.videoUrl||lecture.lectureUrl;if(!value)return {url:null,seekable:false};
  const url=new URL(value),host=url.hostname.toLowerCase();
  if(['youtube.com','www.youtube.com','m.youtube.com','youtu.be'].includes(host)){url.searchParams.set('t',String(Math.floor(at)));return {url:url.toString(),seekable:true};}
  return {url:url.toString(),seekable:false};
}
export function validateLecture(meta){
  const courseTitle=String(meta.courseTitle||'').trim(),lectureTitle=String(meta.lectureTitle||'').trim();
  if(!courseTitle||courseTitle.length>150||!lectureTitle||lectureTitle.length>150)throw new Error('Course and lecture titles are required (up to 150 characters)');
  const links={};for(const key of ['lectureUrl','videoUrl']){const value=String(meta[key]||'').trim();if(!value){links[key]=null;continue;}const url=new URL(value);if(url.protocol!=='https:'||url.username||url.password||url.href.length>600)throw new Error('Lecture links must use HTTPS');links[key]=url.toString();}
  return {courseTitle,lectureTitle,...links};
}
