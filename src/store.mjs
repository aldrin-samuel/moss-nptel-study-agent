import { DatabaseSync } from 'node:sqlite';
import { createHash, randomUUID } from 'node:crypto';
import { chunkCues, parseTranscript, validateLecture, sourceUrl, stamp } from './transcript.mjs';

const stop=new Set('a an and are as at be by can could do does for from how i in is it me my of on or our should that the this to was were what when where which why with you your about explain lecture please'.split(' '));
export function queryTerms(question){return [...new Set(question.toLowerCase().match(/[\p{L}\p{N}]{2,}/gu)?.filter(x=>!stop.has(x))||[])].slice(0,10);}

export class Store {
  constructor(path=':memory:'){
    this.db=new DatabaseSync(path);
    this.db.exec(`PRAGMA foreign_keys=ON;
      CREATE TABLE IF NOT EXISTS profiles(id TEXT PRIMARY KEY,created TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS sessions(id TEXT PRIMARY KEY,profile TEXT NOT NULL REFERENCES profiles(id),created TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS notes(id TEXT PRIMARY KEY,profile TEXT NOT NULL REFERENCES profiles(id),text TEXT NOT NULL,created TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS lectures(id TEXT PRIMARY KEY,profile TEXT NOT NULL REFERENCES profiles(id),fingerprint TEXT NOT NULL,course_title TEXT NOT NULL,lecture_title TEXT NOT NULL,lecture_url TEXT,video_url TEXT,cues INTEGER NOT NULL,chunks INTEGER NOT NULL,created TEXT NOT NULL,UNIQUE(profile,fingerprint));
      CREATE TABLE IF NOT EXISTS chunks(id INTEGER PRIMARY KEY,lecture_id TEXT NOT NULL REFERENCES lectures(id),start REAL NOT NULL,end REAL NOT NULL,text TEXT NOT NULL);
      CREATE VIRTUAL TABLE IF NOT EXISTS chunks_fts USING fts5(text,tokenize='porter unicode61');
      CREATE TABLE IF NOT EXISTS turns(id INTEGER PRIMARY KEY,session TEXT NOT NULL REFERENCES sessions(id),question TEXT NOT NULL,answer TEXT NOT NULL,sources TEXT NOT NULL,metrics TEXT NOT NULL,created TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS plans(id TEXT PRIMARY KEY,session TEXT NOT NULL REFERENCES sessions(id),profile TEXT NOT NULL REFERENCES profiles(id),payload TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'prepared',result TEXT,created TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS oauth_states(state TEXT PRIMARY KEY,profile TEXT NOT NULL,created INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS google_connections(profile TEXT PRIMARY KEY,sub TEXT NOT NULL,email TEXT NOT NULL,tokens TEXT NOT NULL,updated TEXT NOT NULL);`);
  }
  newSession(profile){const id=randomUUID(),now=new Date().toISOString();this.db.prepare('INSERT OR IGNORE INTO profiles VALUES (?,?)').run(profile,now);this.db.prepare('INSERT INTO sessions VALUES (?,?,?)').run(id,profile,now);return id;}
  profile(session){return this.db.prepare('SELECT profile FROM sessions WHERE id=?').get(session)?.profile??null;}
  notes(profile){return this.db.prepare('SELECT id,text,created FROM notes WHERE profile=? ORDER BY created DESC LIMIT 20').all(profile);}
  addNote(profile,text){if(typeof text!=='string'||!text.trim()||text.length>300)throw new Error('Note must be 1–300 characters');if(this.notes(profile).length>=20)throw new Error('Note limit reached');const note={id:randomUUID(),text:text.trim(),created:new Date().toISOString()};this.db.prepare('INSERT INTO notes VALUES (?,?,?,?)').run(note.id,profile,note.text,note.created);return note;}
  deleteNote(profile,id){return this.db.prepare('DELETE FROM notes WHERE profile=? AND id=?').run(profile,id).changes>0;}
  turns(session){return this.db.prepare('SELECT question,answer,sources,metrics,created FROM turns WHERE session=? ORDER BY id').all(session).map(r=>({...r,sources:JSON.parse(r.sources),metrics:JSON.parse(r.metrics)}));}
  addTurn(session,question,answer,sources,metrics){this.db.prepare('INSERT INTO turns(session,question,answer,sources,metrics,created) VALUES (?,?,?,?,?,?)').run(session,question,answer,JSON.stringify(sources),JSON.stringify(metrics),new Date().toISOString());}
  lectures(profile){return this.db.prepare('SELECT id,course_title AS courseTitle,lecture_title AS lectureTitle,lecture_url AS lectureUrl,video_url AS videoUrl,cues,chunks,created FROM lectures WHERE profile=? ORDER BY created DESC').all(profile);}
  lecture(profile,id){return this.lectures(profile).find(x=>x.id===id)??null;}
  importLecture(profile,meta,transcript,format){
    const details=validateLecture(meta),cues=parseTranscript(transcript,format),chunks=chunkCues(cues);
    const fingerprint=createHash('sha256').update(JSON.stringify(details)).update(transcript).digest('hex');
    const existing=this.db.prepare('SELECT id FROM lectures WHERE profile=? AND fingerprint=?').get(profile,fingerprint);
    if(existing)return {lecture:this.lecture(profile,existing.id),duplicate:true};
    const id=randomUUID(),created=new Date().toISOString();this.db.exec('BEGIN');
    try{
      this.db.prepare('INSERT INTO lectures VALUES (?,?,?,?,?,?,?,?,?,?)').run(id,profile,fingerprint,details.courseTitle,details.lectureTitle,details.lectureUrl,details.videoUrl,cues.length,chunks.length,created);
      const add=this.db.prepare('INSERT INTO chunks(lecture_id,start,end,text) VALUES (?,?,?,?)'),index=this.db.prepare('INSERT INTO chunks_fts(rowid,text) VALUES (?,?)');
      for(const chunk of chunks){const row=add.run(id,chunk.start,chunk.end,chunk.text);index.run(Number(row.lastInsertRowid),chunk.text);}
      this.db.exec('COMMIT');return {lecture:this.lecture(profile,id),duplicate:false};
    }catch(e){this.db.exec('ROLLBACK');throw e;}
  }
  search(profile,question,lectureId=null,limit=4){
    const terms=queryTerms(question);if(!terms.length)return [];
    const match=terms.map(x=>`"${x}"`).join(' OR ');
    const sql=`SELECT c.id,c.lecture_id AS lectureId,c.start,c.end,c.text,l.course_title AS courseTitle,l.lecture_title AS lectureTitle,l.lecture_url AS lectureUrl,l.video_url AS videoUrl,bm25(chunks_fts) AS rank FROM chunks_fts JOIN chunks c ON c.id=chunks_fts.rowid JOIN lectures l ON l.id=c.lecture_id WHERE chunks_fts MATCH ? AND l.profile=? ${lectureId?'AND c.lecture_id=?':''} ORDER BY rank ASC LIMIT ?`;
    const rows=this.db.prepare(sql).all(...(lectureId?[match,profile,lectureId,Math.min(limit,6)]:[match,profile,Math.min(limit,6)]));
    const distinct=[];for(const row of rows){if(distinct.some(x=>x.lectureId===row.lectureId&&Math.abs(x.start-row.start)<12))continue;distinct.push(row);}return distinct;
  }
  chunk(profile,id){return this.db.prepare('SELECT c.id,c.start,c.end,c.text,l.course_title AS courseTitle,l.lecture_title AS lectureTitle,l.lecture_url AS lectureUrl,l.video_url AS videoUrl FROM chunks c JOIN lectures l ON l.id=c.lecture_id WHERE c.id=? AND l.profile=?').get(id,profile)??null;}
  plans(session){return this.db.prepare('SELECT id,payload,status,result,created FROM plans WHERE session=? ORDER BY created DESC').all(session).map(r=>({...r,payload:JSON.parse(r.payload),result:r.result?JSON.parse(r.result):null}));}
  plan(session,id){return this.plans(session).find(x=>x.id===id)??null;}
  preparePlan(session,profile,{chunkId,start,minutes}){
    if(!Number.isInteger(chunkId))throw new Error('Choose a lecture passage');
    const chunk=this.chunk(profile,chunkId);if(!chunk)throw new Error('Lecture passage not found');
    if(typeof start!=='string'||!/^(\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d)?(?:\.\d{1,3})?)(Z|[+-]\d\d:\d\d)$/.test(start))throw new Error('Choose a date and time with timezone');
    const startTime=new Date(start);if(!Number.isFinite(startTime.getTime())||startTime.getTime()<Date.now()+60000)throw new Error('Choose a future review time');
    if(!Number.isInteger(minutes)||minutes<15||minutes>180)throw new Error('Review duration must be 15–180 minutes');
    const endTime=new Date(startTime.getTime()+minutes*60000),link=sourceUrl(chunk,chunk.start);
    const title=`Study review: ${chunk.lectureTitle}`.slice(0,120);
    const details=`Review ${chunk.courseTitle} / ${chunk.lectureTitle} at ${stamp(chunk.start)}.${link.url?`\nLecture: ${link.url}`:''}`;
    const calendar=new URL('https://calendar.google.com/calendar/render');
    const compact=value=>value.toISOString().replace(/[-:]/g,'').replace(/\.\d{3}/,'');
    calendar.search=new URLSearchParams({action:'TEMPLATE',text:title,dates:`${compact(startTime)}/${compact(endTime)}`,details}).toString();
    const payload={title,details,start:startTime.toISOString(),end:endTime.toISOString(),reviewUrl:calendar.toString()};
    const plan={id:randomUUID(),payload,status:'prepared',result:null,created:new Date().toISOString()};
    this.db.prepare('INSERT INTO plans(id,session,profile,payload,created) VALUES (?,?,?,?,?)').run(plan.id,session,profile,JSON.stringify(payload),plan.created);return plan;
  }
  startPlan(session,id){return this.db.prepare("UPDATE plans SET status='attempted' WHERE id=? AND session=? AND status='prepared'").run(id,session).changes>0;}
  finishPlan(session,id,result){this.db.prepare("UPDATE plans SET status='created',result=? WHERE id=? AND session=? AND status='attempted'").run(JSON.stringify(result),id,session);return this.plan(session,id);}
  failPlan(session,id){this.db.prepare("UPDATE plans SET status='uncertain' WHERE id=? AND session=? AND status='attempted'").run(id,session);}
  newOAuthState(state,profile){this.db.prepare('DELETE FROM oauth_states WHERE created<?').run(Date.now()-600000);this.db.prepare('INSERT INTO oauth_states VALUES (?,?,?)').run(state,profile,Date.now());}
  consumeOAuthState(state,profile){const row=this.db.prepare('SELECT created FROM oauth_states WHERE state=? AND profile=?').get(state,profile);if(!row)return false;this.db.prepare('DELETE FROM oauth_states WHERE state=? AND profile=?').run(state,profile);return Date.now()-row.created<600000;}
  connection(profile){return this.db.prepare('SELECT * FROM google_connections WHERE profile=?').get(profile)??null;}
  saveConnection(profile,sub,email,tokens){this.db.prepare('INSERT INTO google_connections VALUES (?,?,?,?,?) ON CONFLICT(profile) DO UPDATE SET sub=excluded.sub,email=excluded.email,tokens=excluded.tokens,updated=excluded.updated').run(profile,sub,email,tokens,new Date().toISOString());}
  updateTokens(profile,tokens){this.db.prepare('UPDATE google_connections SET tokens=?,updated=? WHERE profile=?').run(tokens,new Date().toISOString(),profile);}
  deleteConnection(profile){this.db.prepare('DELETE FROM google_connections WHERE profile=?').run(profile);}
  close(){this.db.close();}
}
