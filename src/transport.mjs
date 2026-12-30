import { AsyncLocalStorage } from 'node:async_hooks';
import { channel } from 'node:diagnostics_channel';
import { performance } from 'node:perf_hooks';

// Native Node fetch uses a shared Undici connection pool. Observe it rather
// than introducing a second HTTP client or changing TLS verification.
const context=new AsyncLocalStorage(),requests=new WeakMap(),sockets=new WeakMap(),responses=new WeakMap();
function elapsed(start,end=performance.now()){return Number(Math.max(0,end-start).toFixed(2));}
channel('undici:request:create').subscribe(({request})=>{const t=context.getStore();if(t&&request)requests.set(request,t);});
channel('undici:client:sendHeaders').subscribe(({request,socket})=>{
  const t=requests.get(request);if(!t)return;
  const count=socket?sockets.get(socket)||0:0;
  if(socket)sockets.set(socket,count+1);
  t.sends++;t.sentAt=performance.now();t.connectionReused=socket?count>0:null;
});
channel('undici:request:headers').subscribe(({request})=>{const t=requests.get(request);if(t)t.headersAt=performance.now();});

export function snapshot(t,firstTextAt=null){
  if(!t)return null;
  return {observed:t.sentAt!==null,connectionReused:t.connectionReused,sendAttempts:t.sends,requestToSendMs:t.sentAt===null?null:elapsed(t.start,t.sentAt),sendToHeadersMs:t.sentAt===null||t.headersAt===null?null:elapsed(t.sentAt,t.headersAt),fetchToHeadersMs:t.resolvedAt===null?null:elapsed(t.start,t.resolvedAt),headersToFirstTextMs:firstTextAt===null||t.resolvedAt===null?null:elapsed(t.resolvedAt,firstTextAt)};
}
export async function tracedFetch(fetcher,url,options){
  const t={start:performance.now(),sentAt:null,headersAt:null,resolvedAt:null,connectionReused:null,sends:0};
  const res=await context.run(t,()=>fetcher(url,options));t.resolvedAt=performance.now();responses.set(res,t);return res;
}
export function transportMetrics(response,firstTextAt=null){return snapshot(responses.get(response),firstTextAt);}
export function safeNetworkCode(e){const code=e?.cause?.code??e?.code??e?.name??'NETWORK';return /^[A-Za-z0-9_]{1,64}$/.test(code)?code:'NETWORK';}
export const MOSS_ENDPOINT='https://inference.moss.dev/v1/responses';
export const MOSS_MODELS_ENDPOINT='https://inference.moss.dev/v1/models';
// HEAD is intentionally unauthenticated: warms transport, not the model or reply cache.
export async function warmConnection(fetcher=fetch,{signal=AbortSignal.timeout(10000)}={}){
  const start=performance.now();const res=await tracedFetch(fetcher,MOSS_ENDPOINT,{method:'HEAD',signal,redirect:'manual'});
  await res.body?.cancel();return {status:res.status,elapsedMs:elapsed(start),transport:transportMetrics(res)};
}
