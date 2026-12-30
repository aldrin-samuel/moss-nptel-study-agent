import http from 'node:http';
import { readFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { randomUUID, randomBytes } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { Store } from './store.mjs';
import { MossProvider } from './moss.mjs';
import { CalendarClient } from './calendar.mjs';
import { sourceUrl, stamp } from './transcript.mjs';

const staticFiles={'/':['index.html','text/html; charset=utf-8'],'/app.js':['app.js','text/javascript; charset=utf-8'],'/style.css':['style.css','text/css; charset=utf-8']};
const headers={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY','Content-Security-Policy':"default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; frame-ancestors 'none'"};
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const profileCookie=req=>{const value=/(?:^|;\s*)study_profile=([0-9a-f-]{36})(?:;|$)/.exec(req.headers.cookie||'')?.[1];return uuid.test(value||'')?value:null;};
const json=(res,status,value,extra={})=>{res.writeHead(status,{...headers,'Content-Type':'application/json',...extra});res.end(JSON.stringify(value));};
async function parseBody(req){const chunks=[];let total=0;for await(const chunk of req){total+=chunk.length;if(total>2_200_000)throw new Error('Request exceeds 2.2 MB');chunks.push(chunk);}try{return JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{throw new Error('Invalid JSON');}}
const validQuestion=value=>{if(typeof value!=='string'||!value.trim()||value.length>2000)throw new Error('Question must be 1–2,000 characters');return value.trim();};

export function createApp({store=new Store(),provider=new MossProvider(),calendar=new CalendarClient(),publicOrigin=process.env.PUBLIC_ORIGIN||null}={}){
  const active=new Set();
  async function googleAccess(profile){const row=store.connection(profile);if(!row)throw new Error('Connect Google Calendar first');const tokens=calendar.open(row.tokens);if(tokens.expiresAt>Date.now()+60000)return tokens.accessToken;if(!tokens.refreshToken)throw new Error('Reconnect Google Calendar');const fresh=await calendar.refresh(tokens.refreshToken);if(!fresh.access_token)throw new Error('Google did not renew access');const next={...tokens,accessToken:fresh.access_token,expiresAt:Date.now()+(fresh.expires_in??3600)*1000};store.updateTokens(profile,calendar.seal(next));return next.accessToken;}
  const server=http.createServer(async(req,res)=>{
    const started=performance.now();
    try{
      const path=new URL(req.url,'http://localhost').pathname;
      if(['POST','DELETE'].includes(req.method)&&req.headers.origin&&req.headers.origin!==(publicOrigin||`http://${req.headers.host}`))return json(res,403,{error:'Cross-origin request rejected'});
      if(req.method==='GET'&&staticFiles[path]){const [name,type]=staticFiles[path];res.writeHead(200,{...headers,'Content-Type':type});return res.end(readFileSync(new URL('../public/'+name,import.meta.url)));}
      if(req.method==='GET'&&path==='/example.vtt'){res.writeHead(200,{...headers,'Content-Type':'text/vtt; charset=utf-8'});return res.end(readFileSync(new URL('../sample/example.vtt',import.meta.url)));}
      if(req.method==='GET'&&path==='/api/health')return json(res,200,{ok:true,mossConfigured:provider.configured,model:provider.model});
      if(req.method==='GET'&&path==='/api/google/callback'){
        if(!calendar.configured)return res.writeHead(302,{...headers,Location:'/?google=unavailable'}).end();
        const params=new URL(req.url,'http://localhost').searchParams,profile=profileCookie(req),state=params.get('state');
        if(!profile||!state||!store.consumeOAuthState(state,profile))return res.writeHead(302,{...headers,Location:'/?google=invalid-state'}).end();
        if(params.get('error'))return res.writeHead(302,{...headers,Location:'/?google=cancelled'}).end();
        try{const grant=await calendar.exchange(params.get('code')||'');const scopes=new Set((grant.scope||'').split(' '));if(!grant.access_token||!grant.refresh_token||!scopes.has('https://www.googleapis.com/auth/calendar.events'))throw new Error('Calendar permission missing');const account=await calendar.account(grant.access_token);store.saveConnection(profile,account.sub,account.email,calendar.seal({accessToken:grant.access_token,refreshToken:grant.refresh_token,expiresAt:Date.now()+(grant.expires_in??3600)*1000}));return res.writeHead(302,{...headers,Location:'/?google=connected'}).end();}
        catch{return res.writeHead(302,{...headers,Location:'/?google=failed'}).end();}
      }
      if(req.method==='POST'&&path==='/api/sessions'){
        const profile=profileCookie(req)||randomUUID(),session=store.newSession(profile);
        const cookie=`study_profile=${profile}; HttpOnly; SameSite=Lax; Path=/; Max-Age=2592000${publicOrigin?.startsWith('https://')?'; Secure':''}`;
        return json(res,201,{session},{'Set-Cookie':cookie});
      }
      const googleRoute=/^\/api\/sessions\/([0-9a-f-]{36})\/google(?:\/(connect|disconnect))?$/.exec(path);
      if(googleRoute){const profile=store.profile(googleRoute[1]);if(!profile||profileCookie(req)!==profile)return json(res,404,{error:'Study session not found'});
        if(req.method==='GET'&&!googleRoute[2])return json(res,200,{configured:calendar.configured,connected:Boolean(store.connection(profile)),email:store.connection(profile)?.email??null});
        if(req.method==='POST'&&googleRoute[2]==='connect'){if(!calendar.configured)return json(res,503,{error:'Google Calendar OAuth is not configured'});const state=randomBytes(32).toString('base64url');store.newOAuthState(state,profile);return json(res,200,{url:calendar.authorizationUrl(state)});}
        if(req.method==='POST'&&googleRoute[2]==='disconnect'){const connection=store.connection(profile);store.deleteConnection(profile);let warning=null;if(connection&&calendar.configured)try{await calendar.revoke(calendar.open(connection.tokens).refreshToken);}catch{warning='Removed locally. Revoke app access in Google Account settings if needed.';}return json(res,200,{connected:false,warning});}
        return json(res,404,{error:'Not found'});
      }
      const planRoute=/^\/api\/sessions\/([0-9a-f-]{36})\/plans(?:\/([0-9a-f-]{36})\/confirm)?$/.exec(path);
      if(planRoute){const [_,sid,id]=planRoute,profile=store.profile(sid);if(!profile||profileCookie(req)!==profile)return json(res,404,{error:'Study session not found'});
        if(req.method==='POST'&&!id){const input=await parseBody(req);return json(res,201,{plan:store.preparePlan(sid,profile,input)});}
        if(req.method==='POST'&&id){if(!calendar.configured)return json(res,503,{error:'Google Calendar OAuth is not configured'});const plan=store.plan(sid,id);if(!plan)return json(res,404,{error:'Review plan not found'});if(plan.status==='created')return json(res,200,{plan});if(plan.status!=='prepared')return json(res,409,{error:'This plan was already attempted. Check Google Calendar before preparing another.'});const accessToken=await googleAccess(profile);if(!store.startPlan(sid,id))return json(res,409,{error:'Plan is already being processed'});try{return json(res,201,{plan:store.finishPlan(sid,id,await calendar.createEvent(accessToken,plan.payload))});}catch(e){store.failPlan(sid,id);return json(res,502,{error:`Calendar creation could not be verified: ${e.message}. Check your account before retrying.`});}}
        return json(res,404,{error:'Not found'});
      }
      const route=/^\/api\/sessions\/([0-9a-f-]{36})(?:\/(lectures|notes|ask)(?:\/([0-9a-f-]{36}))?)?$/.exec(path);
      if(!route)return json(res,404,{error:'Not found'});
      const [,session,action,item]=route,profile=store.profile(session);
      if(!profile||profileCookie(req)!==profile)return json(res,404,{error:'Study session not found'});
      if(req.method==='GET'&&!action)return json(res,200,{turns:store.turns(session),lectures:store.lectures(profile),notes:store.notes(profile),plans:store.plans(session)});
      if(req.method==='POST'&&action==='lectures'&&!item){const input=await parseBody(req);const result=store.importLecture(profile,input,input.transcript,input.format);return json(res,result.duplicate?200:201,result);}
      if(req.method==='POST'&&action==='notes'&&!item){const input=await parseBody(req);const note=store.addNote(profile,input.text);return json(res,201,{note,notes:store.notes(profile)});}
      if(req.method==='DELETE'&&action==='notes'&&item){if(!store.deleteNote(profile,item))return json(res,404,{error:'Note not found'});return json(res,200,{notes:store.notes(profile)});}
      if(req.method==='POST'&&action==='ask'&&!item){
        if(active.has(session))return json(res,409,{error:'Another answer is in progress'});
        const input=await parseBody(req),question=validQuestion(input.question),lectureId=input.lectureId||null;
        if(lectureId&&(!uuid.test(lectureId)||!store.lecture(profile,lectureId)))throw new Error('Choose an imported lecture');
        const prior=store.turns(session),query=/\b(it|that|this|previous|again)\b/i.test(question)&&prior.length?`${prior.at(-1).question} ${question}`:question;
        const retrievedAt=performance.now(),hits=store.search(profile,query,lectureId),retrievalMs=Number((performance.now()-retrievedAt).toFixed(2));
        if(hits.length&&!provider.configured)return json(res,503,{error:'Configure MOSS credentials to answer from the transcript'});
        const sources=hits.map((hit,i)=>{const link=sourceUrl(hit,hit.start);return {id:`S${i+1}`,chunkId:hit.id,lectureId:hit.lectureId,courseTitle:hit.courseTitle,lectureTitle:hit.lectureTitle,start:hit.start,end:hit.end,timestamp:stamp(hit.start),text:hit.text,url:link.url,seekable:link.seekable};});
        active.add(session);const abort=new AbortController(),timer=setTimeout(()=>abort.abort(),45000);res.on('close',()=>abort.abort());
        res.writeHead(200,{...headers,'Content-Type':'text/event-stream; charset=utf-8','X-Accel-Buffering':'no','Connection':'keep-alive'});
        const emit=value=>{if(!res.destroyed)res.write(`data: ${JSON.stringify(value)}\n\n`);};
        let answer='',ttft=null,providerTtft=null,usage=null,transport=null,requestId=null;
        try{
          emit({type:'meta',retrievalMs,sourceCount:sources.length,modelUsed: Boolean(hits.length)});
          if(!hits.length){answer='I could not find a relevant passage in your imported lecture transcript. Try a more specific term or import the lecture that covers this topic.';emit({type:'delta',text:answer});}
          else for await(const event of provider.answer({question,hits,notes:store.notes(profile),history:prior.slice(-1),signal:abort.signal})){
            if(event.type==='delta'){if(ttft===null){ttft=performance.now()-started;providerTtft=event.providerElapsed;}answer+=event.text;emit({type:'delta',text:event.text});}
            if(event.type==='done'){usage=event.usage;transport=event.transport;requestId=event.requestId;}
          }
          if(!answer)throw new Error('No answer text returned');
          const metrics={serverTtftMs:ttft===null?null:Number(ttft.toFixed(2)),providerTtftMs:providerTtft===null?null:Number(providerTtft.toFixed(2)),retrievalMs,totalMs:Number((performance.now()-started).toFixed(2)),modelUsed:Boolean(hits.length),transport,usage,requestId};
          store.addTurn(session,question,answer,sources,metrics);emit({type:'done',metrics,sources});
        }catch(e){emit({type:'error',message:abort.signal.aborted?'Request cancelled or timed out':e.message});}
        finally{clearTimeout(timer);active.delete(session);res.end();}
        return;
      }
      return json(res,404,{error:'Not found'});
    }catch(e){if(!res.headersSent)json(res,400,{error:e.message});else res.end();}
  });
  return {server,store,provider};
}

if(process.argv[1]&&fileURLToPath(import.meta.url)===process.argv[1]){
  const defaultDir=fileURLToPath(new URL('../data/',import.meta.url));mkdirSync(defaultDir,{recursive:true});
  const app=createApp({store:new Store(process.env.DB_PATH||fileURLToPath(new URL('../data/study.sqlite',import.meta.url)))});
  const host=process.env.HOST||'127.0.0.1',port=Number(process.env.PORT||8788),keepaliveMs=Number(process.env.MOSS_KEEPALIVE_MS||0);
  if(!['127.0.0.1','localhost','::1'].includes(host)&&!process.env.PUBLIC_ORIGIN?.startsWith('https://'))throw new Error('Public hosting requires HTTPS PUBLIC_ORIGIN');
  if(!Number.isInteger(keepaliveMs)||keepaliveMs<0||(keepaliveMs>0&&keepaliveMs<1000))throw new Error('MOSS_KEEPALIVE_MS must be 0 or at least 1000');
  if(app.provider.configured&&process.env.MOSS_WARMUP!=='false'){try{await app.provider.warm(AbortSignal.timeout(10000));console.log('MOSS connection ready');}catch{console.warn('MOSS warm-up failed; first answer may be slower');}}
  app.server.listen(port,host,()=>console.log(`NPTEL Study Agent listening on http://${host}:${port}`));
  let keeping=false;const interval=app.provider.configured&&keepaliveMs?setInterval(async()=>{if(keeping)return;keeping=true;try{await app.provider.keepAlive(AbortSignal.timeout(10000));}catch{console.warn('MOSS keepalive failed');}finally{keeping=false;}},keepaliveMs):null;interval?.unref();
  process.on('SIGINT',()=>{if(interval)clearInterval(interval);app.server.close(()=>{app.store.close();process.exit(0);});});
}
