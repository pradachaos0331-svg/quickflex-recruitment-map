import assert from 'node:assert/strict';
import {HOST,REMEMBER_TTL,hash,accountHash,seal,createSession,loadSession,verifiedSession} from '../functions/_lib/naver-session.js';
import {onRequestGet,onRequestPost as authPost} from '../functions/api/naver/[action].js';
import {onRequestPost as publish} from '../functions/api/recruit/publish.js';
let now=1_900_000_000_000;const realNow=Date.now;Date.now=()=>now;
const sessions=new Map(),companies=new Map(),secret='fake-only-test-encryption-key-long-enough', env={NAVER_CLIENT_ID:'fake-client-id',NAVER_CLIENT_SECRET:'fake-client-secret',SESSION_ENCRYPTION_KEY:secret,RECRUIT_PUBLISH_ENABLED:'true'};
const changes=n=>({success:true,meta:{changes:n}});
env.AUTH_DB={prepare(sql){return {bind(...args){return {
 async first(){if(sql.startsWith('SELECT encrypted_token,expires_at')){const r=sessions.get(args[0]);return r&&r.expires_at>args[1]?{...r}:null;}
 if(sql.startsWith('SELECT company_name'))return companies.get(args[0])??null;
 throw Error('unexpected first '+sql);},
 async run(){
 if(sql.startsWith('INSERT INTO auth_sessions')){sessions.set(args[0],{encrypted_token:args[1],created_at:args[2],expires_at:args[3]});return changes(1);}
 if(sql.startsWith('DELETE FROM auth_sessions WHERE expires_at')){let n=0;for(const [id,r] of sessions)if(r.expires_at<=args[0]||id===args[1]){sessions.delete(id);n++;}return changes(n);}
 if(sql.startsWith('DELETE FROM auth_sessions WHERE session_hash=? AND encrypted_token=?')){const r=sessions.get(args[0]);return changes(r?.encrypted_token===args[1]&&sessions.delete(args[0])?1:0);}
 if(sql==='DELETE FROM auth_sessions WHERE session_hash=?')return changes(sessions.delete(args[0])?1:0);
 if(sql.startsWith('UPDATE auth_sessions SET encrypted_token=')){const r=sessions.get(args[1]);if(!r||r.encrypted_token!==args[2]||r.expires_at<=args[3])return changes(0);r.encrypted_token=args[0];return changes(1);}
 if(sql.startsWith('INSERT INTO company_profiles')){const [id,company_name,representative,business_address,contact_phone,qualifications]=args;companies.set(id,{company_name,representative,business_address,contact_phone,qualifications});return changes(1);}
 if(sql.startsWith('DELETE FROM company_profiles'))return changes(companies.delete(args[0])?1:0);
 throw Error('unexpected run '+sql);
 }
};}};}};
let requests=[],refreshMode='ok',authMember='alice',authHasRefresh=true,refreshGate=null,refreshStarted=null,profileMode='ok',profileMembers=new Map(),issued=0;
const credentials=(member,refresh=true)=>{const access_token='fake-access-'+member+'-'+(++issued);profileMembers.set(access_token,member);return {access_token,expires_in:'3600',...(refresh?{refresh_token:'fake-refresh-'+member}:{})};};
globalThis.fetch=async(url,options={})=>{
 if(url==='https://nid.naver.com/oauth2.0/token'){
 const grant=options.body.get('grant_type');requests.push({type:grant,grant});assert.equal(options.method,'POST');assert.equal(options.body.get('client_id'),env.NAVER_CLIENT_ID);assert.equal(options.body.get('client_secret'),env.NAVER_CLIENT_SECRET);assert.equal(options.redirect,'error');
 if(grant==='authorization_code')return Response.json(credentials(authMember,authHasRefresh));
 assert.equal(grant,'refresh_token');
 const member=options.body.get('refresh_token').replace(/^fake-refresh-/,'').replace(/-rotated$/,'');
 if(refreshStarted)refreshStarted();
 if(refreshGate)await refreshGate;
 if(refreshMode==='invalid')return Response.json({error:'invalid_grant'},{status:400});
 if(refreshMode==='network')throw Error('timeout');
 if(refreshMode==='503')return Response.json({error:'server_error'},{status:503});
 if(refreshMode==='rotates'){return Response.json({...credentials(member,false),refresh_token:'fake-refresh-'+member+'-rotated'});}
 return Response.json(credentials(member,false));
 }
 if(url==='https://openapi.naver.com/v1/nid/me'){
 const access=options.headers.Authorization?.slice(7),member=profileMembers.get(access);
 requests.push({type:'profile',access});
 if(profileMode==='503')return Response.json({error:'upstream'},{status:503});
 if(profileMode==='revoked'||!member)return Response.json({errorCode:'024'},{status:401});
 if(profileMode==='mismatch')return Response.json({resultcode:'00',response:{id:'another-person'}});
 return Response.json({resultcode:'00',response:{id:member}});
 }
 if(url.startsWith('https://openapi.naver.com/v1/cafe/')){
 requests.push({type:'publish',access:options.headers.Authorization?.slice(7),url});
 return Response.json({message:{status:200,result:{articleId:123456}}});
 }
 throw Error('unexpected network '+url);
};
const req=(path,sid,method='GET',body,tag,extra={})=>new Request(HOST+path,{method,body,headers:{...(sid?{Cookie:'__Host-recruit_session='+sid}:{}),...(method==='POST'?{Origin:HOST}:{}),...(tag?{'X-Recruit-Session':tag}:{}),...extra}});
const get=(action,r)=>onRequestGet({request:r,env,params:{action}});
const post=(action,r)=>authPost({request:r,env,params:{action}});
const session=(sid)=>get('session',req('/api/naver/session',sid));
const companyData=member=>({company_name:'company-'+member,representative:'rep-'+member,business_address:'address-'+member,contact_phone:'010-0000-0000',qualifications:'test'});
const save=(sid,member,tag)=>post('company',req('/api/naver/company',sid,'POST',JSON.stringify(companyData(member)),tag,{'Content-Type':'application/json'}));
const company=(sid,tag)=>get('company',req('/api/naver/company',sid,'GET',undefined,tag));
const make=async(member,remember=true)=>createSession(env,credentials(member),member,remember);
const count=type=>requests.filter(r=>r.type===type).length;
let tests=0;
function pass(name){tests++;console.log('PASS '+name);requests=[];refreshMode='ok';profileMode='ok';refreshGate=null;refreshStarted=null;}
try{
 // Exercise the actual OAuth login and callback, including the state-bound opt-in.
 let r=await get('login',req('/api/naver/login?remember=1'));
 const state=new URL(r.headers.get('Location')).searchParams.get('state');
 const cookies=r.headers.getSetCookie();assert.ok(cookies.some(c=>c.startsWith('__Host-naver_remember='+state+';')&&c.includes('HttpOnly')&&c.includes('SameSite=Lax')));
 r=await get('callback',req('/api/naver/callback?state='+state+'&code=fake-code',null,'GET',undefined,null,{Cookie:'__Host-naver_state='+state+'; __Host-naver_remember='+state}));
 const cookie=r.headers.getSetCookie().find(c=>c.startsWith('__Host-recruit_session='));
 assert.ok(cookie.includes('Max-Age='+REMEMBER_TTL)&&cookie.includes('Secure')&&cookie.includes('HttpOnly')&&cookie.includes('SameSite=Lax'));
 const sid=cookie.match(/__Host-recruit_session=([a-f0-9]{64})/)[1];
 const stored=sessions.get(await hash(sid));assert.equal(stored.expires_at,now+REMEMBER_TTL*1000);
 assert.ok(!stored.encrypted_token.includes('fake-refresh')&&!stored.encrypted_token.includes('fake-access'));
 const ss=await (await session(sid)).json();assert.equal(ss.authenticated,true);assert.equal(ss.remembered,true);assert.equal(ss.expiresAt,stored.expires_at);assert.ok(!JSON.stringify(ss).includes('fake-access')&&!JSON.stringify(ss).includes('fake-refresh'));pass('OAuth callback opt-in stores encrypted credentials, 7-day fixed cookie, no browser token');
 r=await get('login',req('/api/naver/login'));const state2=new URL(r.headers.get('Location')).searchParams.get('state');
 r=await get('callback',req('/api/naver/callback?state='+state2+'&code=fake-code',null,'GET',undefined,null,{Cookie:'__Host-naver_state='+state2+'; __Host-naver_remember='+'f'.repeat(64)}));
 const normal=r.headers.getSetCookie().find(c=>c.startsWith('__Host-recruit_session='));
 assert.ok(normal.includes('Max-Age=3600'));const ordinary=normal.match(/=([a-f0-9]{64})/)[1];
 assert.equal((await loadSession(req('/api/naver/session',ordinary),env)).data.refresh,null);pass('normal login stays one hour and mismatched remember state cannot enable persistence');
 authHasRefresh=false;r=await get('login',req('/api/naver/login?remember=1'));const state3=new URL(r.headers.get('Location')).searchParams.get('state');
 r=await get('callback',req('/api/naver/callback?state='+state3+'&code=fake-code',null,'GET',undefined,null,{Cookie:'__Host-naver_state='+state3+'; __Host-naver_remember='+state3}));
 assert.match(r.headers.getSetCookie().find(c=>c.startsWith('__Host-recruit_session=')),/Max-Age=3600/);authHasRefresh=true;pass('opt-in without provider refresh token falls back to one hour');
 r=await get('callback',req('/api/naver/callback?state=wrong&code=fake-code',null,'GET',undefined,null,{Cookie:'__Host-naver_state='+state3}));assert.match(r.headers.get('Location'),/login=failed/);assert.equal(count('authorization_code'),0);pass('incorrect OAuth state never exchanges code');
 const alice=(await make('alice')).sid,bob=(await make('bob')).sid;
 const aTag=(await (await session(alice)).json()).sessionTag,bTag=(await (await session(bob)).json()).sessionTag;assert.notEqual(aTag,bTag);
 assert.equal((await save(alice,'alice',aTag)).status,200);assert.equal((await save(bob,'bob',bTag)).status,200);
 assert.equal((await (await company(alice,aTag)).json()).profile.company_name,'company-alice');assert.equal((await (await company(bob,bTag)).json()).profile.company_name,'company-bob');
 assert.equal((await save(bob,'bad',aTag)).status,409);assert.equal((await save(bob,'bad')).status,409);assert.equal((await (await company(bob,bTag)).json()).profile.company_name,'company-bob');pass('two accounts isolate company profiles and stale tabs cannot write to switched account');
 now+=3601*1000;
 const oldAlice=sessions.get(await hash(alice)).expires_at;
 r=await session(alice);assert.equal(r.status,200);assert.equal((await r.json()).authenticated,true);assert.equal(count('refresh_token'),1);
 assert.equal(sessions.get(await hash(alice)).expires_at,oldAlice);assert.equal((await loadSession(req('/api/naver/session',alice),env)).data.refresh,'fake-refresh-alice');
 assert.equal((await (await company(alice,aTag)).json()).profile.company_name,'company-alice');assert.equal(count('refresh_token'),1);pass('automatic refresh on expiry, prior refresh token retained, company restored, fixed session expiry');
 const loggedOut=await session(ordinary);assert.equal((await loggedOut.json()).authenticated,false);assert.equal(count('refresh_token'),0);pass('ordinary login expiry does not perform refresh');
 refreshMode='rotates';r=await session(bob);assert.equal((await r.json()).authenticated,true);assert.equal((await loadSession(req('/api/naver/session',bob),env)).data.refresh,'fake-refresh-bob-rotated');pass('rotated provider refresh token replaces previous token');
 const transient=(await make('temp')).sid;now+=3601*1000;refreshMode='503';
 r=await session(transient);assert.equal(r.status,503);assert.equal((await r.json()).authenticated,null);assert.equal(count('refresh_token'),1);
 assert.ok(sessions.has(await hash(transient)));r=await session(transient);assert.equal(r.status,503);assert.equal(count('refresh_token'),1);
 now+=16_000;refreshMode='ok';assert.equal((await (await session(transient)).json()).authenticated,true);assert.equal(count('refresh_token'),2);pass('temporary refresh failure keeps session and backs off, later succeeds');
 const dead=(await make('dead')).sid;now+=3601*1000;refreshMode='invalid';r=await session(dead);assert.equal((await r.json()).reauthRequired,true);assert.ok(!sessions.has(await hash(dead)));assert.ok(sessions.has(await hash(alice)));pass('provider invalid_grant clears only the affected local session');
 const concurrency=(await make('concurrent')).sid;now+=3601*1000;
 let release,started;refreshGate=new Promise(resolve=>release=resolve);const seen=new Promise(resolve=>started=resolve);refreshStarted=started;
 const first=session(concurrency);await seen;
 const second=await session(concurrency);assert.equal(second.status,503);assert.equal(count('refresh_token'),1);
 release();assert.equal((await (await first).json()).authenticated,true);assert.equal((await (await session(concurrency)).json()).authenticated,true);assert.equal(count('refresh_token'),1);pass('parallel refresh uses one upstream call only');
 const logoutRace=(await make('race')).sid;now+=3601*1000;let finish,notify;refreshGate=new Promise(resolve=>finish=resolve);const wait=new Promise(resolve=>notify=resolve);refreshStarted=notify;
 const pending=session(logoutRace);await wait;r=await post('logout',req('/api/naver/logout',logoutRace,'POST'));
 assert.ok(r.headers.getSetCookie().some(c=>c.startsWith('__Host-recruit_session=;')&&c.includes('Max-Age=0')));
 finish();await pending;assert.ok(!sessions.has(await hash(logoutRace)));assert.equal((await (await session(logoutRace)).json()).authenticated,false);pass('logout during refresh cannot resurrect the session');
 const tamper=(await make('tamper')).sid,other='e'.repeat(64);sessions.set(await hash(other),{...sessions.get(await hash(tamper))});
 assert.equal((await (await session(other)).json()).authenticated,false);assert.equal(count('profile'),0);pass('ciphertext copied to a different session ID fails authenticated encryption');
 const mismatch=(await make('mismatch')).sid;profileMode='mismatch';
 assert.equal((await (await session(mismatch)).json()).reauthRequired,true);assert.ok(!sessions.has(await hash(mismatch)));pass('identity mismatch is rejected before any company access');
 const legacySid='d'.repeat(64),legacyId=await hash(legacySid),credential=credentials('legacy');sessions.set(legacyId,{encrypted_token:await seal(credential.access_token,secret,legacyId),expires_at:now+1000,created_at:now});
 assert.equal((await (await session(legacySid)).json()).authenticated,true);assert.equal(count('refresh_token'),0);pass('legacy encrypted access-only session remains compatible');
 const forPost=(await make('poster')).sid;now+=3601*1000;const f=new FormData();f.append('title','테스트');f.append('body','모의 게시 테스트');f.append('cafe','택배종사자모임');f.append('confirm','yes');
 r=await publish({request:req('/api/recruit/publish',forPost,'POST',f,(await loadSession(req('/api/naver/session',forPost),env)).tag),env});assert.equal((await r.json()).results[0].status,'success');assert.equal(count('refresh_token'),1);assert.equal(count('publish'),1);assert.equal(requests.find(x=>x.type==='publish').access,requests.filter(x=>x.type==='profile').at(-1).access);pass('validated posting uses refreshed access token, exactly one cafe request');
 const noRefresh=(await make('expired')).sid;now+=REMEMBER_TTL*1000+1;assert.equal((await (await session(noRefresh)).json()).authenticated,false);assert.equal(count('refresh_token'),0);pass('seven-day absolute expiry cannot be extended by refresh');
 console.log(tests+' session tests passed; all remote calls simulated');
}finally{Date.now=realNow;}
