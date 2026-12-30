import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

async function checked(response){if(!response.ok)throw new Error(`Google request failed (${response.status})`);return response.json();}
export class CalendarClient {
  constructor({clientId=process.env.GOOGLE_CLIENT_ID,clientSecret=process.env.GOOGLE_CLIENT_SECRET,redirectUri=process.env.GOOGLE_REDIRECT_URI,tokenKey=process.env.GOOGLE_TOKEN_KEY,fetcher=fetch}={}){
    Object.assign(this,{clientId,clientSecret,redirectUri,fetcher});this.key=tokenKey?Buffer.from(tokenKey,'base64url'):null;
    if(tokenKey&&this.key.length!==32)throw new Error('GOOGLE_TOKEN_KEY must encode 32 bytes');
    if(redirectUri){const url=new URL(redirectUri);if(url.pathname!=='/api/google/callback'||(url.protocol!=='https:'&&!['127.0.0.1','localhost','[::1]'].includes(url.hostname)))throw new Error('Use the Google callback path and HTTPS outside localhost');}
    this.configured=Boolean(clientId&&clientSecret&&redirectUri&&this.key?.length===32);
  }
  authorizationUrl(state){const url=new URL('https://accounts.google.com/o/oauth2/v2/auth');url.search=new URLSearchParams({client_id:this.clientId,redirect_uri:this.redirectUri,response_type:'code',scope:'openid email https://www.googleapis.com/auth/calendar.events',access_type:'offline',prompt:'consent',state}).toString();return url.toString();}
  async token(values){const response=await this.fetcher('https://oauth2.googleapis.com/token',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({client_id:this.clientId,client_secret:this.clientSecret,...values}),signal:AbortSignal.timeout(15000)});return checked(response);}
  exchange(code){return this.token({code,redirect_uri:this.redirectUri,grant_type:'authorization_code'});}
  refresh(value){return this.token({refresh_token:value,grant_type:'refresh_token'});}
  async account(accessToken){const response=await this.fetcher('https://openidconnect.googleapis.com/v1/userinfo',{headers:{Authorization:`Bearer ${accessToken}`},signal:AbortSignal.timeout(15000)});const info=await checked(response);if(!info.sub||!info.email||!info.email_verified)throw new Error('Google account was not verified');return {sub:info.sub,email:info.email};}
  seal(value){const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',this.key,iv),data=Buffer.concat([cipher.update(JSON.stringify(value)),cipher.final()]);return Buffer.concat([iv,cipher.getAuthTag(),data]).toString('base64url');}
  open(value){const data=Buffer.from(value,'base64url'),decipher=createDecipheriv('aes-256-gcm',this.key,data.subarray(0,12));decipher.setAuthTag(data.subarray(12,28));return JSON.parse(Buffer.concat([decipher.update(data.subarray(28)),decipher.final()]).toString());}
  async createEvent(accessToken,plan){const response=await this.fetcher('https://www.googleapis.com/calendar/v3/calendars/primary/events',{method:'POST',headers:{Authorization:`Bearer ${accessToken}`,'Content-Type':'application/json'},body:JSON.stringify({summary:plan.title,description:plan.details,start:{dateTime:plan.start},end:{dateTime:plan.end}}),signal:AbortSignal.timeout(15000)});const event=await checked(response);if(!event.id)throw new Error('Google did not return an event ID');return {id:event.id,url:event.htmlLink||'https://calendar.google.com/calendar/u/0/r'};}
  async revoke(value){const response=await this.fetcher('https://oauth2.googleapis.com/revoke',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({token:value}),signal:AbortSignal.timeout(15000)});if(!response.ok)throw new Error('Google could not revoke the grant');}
}
