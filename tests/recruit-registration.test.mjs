import assert from 'node:assert/strict';
import {onRequestPost} from '../functions/api/recruit/publish.js';
import {onRequestGet} from '../functions/api/naver/[action].js';
const HOST='https://recruit-posting-test.pages.dev', sid='a'.repeat(64), secret='fake-test-key-only-01234567890123456789', token='fake-test-token-only';
const enc=new TextEncoder();
const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',enc.encode(sid))),x=>x.toString(16).padStart(2,'0')).join('');
const key=await crypto.subtle.importKey('raw',await crypto.subtle.digest('SHA-256',enc.encode(secret)),{name:'AES-GCM'},false,['encrypt']);
const iv=crypto.getRandomValues(new Uint8Array(12));const encrypted=new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:enc.encode(hash)},key,enc.encode(token)));
const row={encrypted_token:btoa(String.fromCharCode(...iv,...encrypted)),expires_at:Date.now()+3600000};
let dbRow=row;
const env={AUTH_DB:{prepare:()=>({bind:()=>({first:async()=>dbRow,run:async()=>({meta:{changes:1}})})})},SESSION_ENCRYPTION_KEY:secret,RECRUIT_PUBLISH_ENABLED:'true',NAVER_CLIENT_ID:'fake-client',NAVER_CLIENT_SECRET:'fake-client-secret'};
let requests=[], profileMode='ok',outcomes=[];
globalThis.fetch=async(url,options)=>{
 requests.push({url,options});
 assert.equal(options.headers.Authorization,'Bearer '+token);
 if(url.endsWith('/v1/nid/me')){
 if(profileMode==='network')throw Error('offline');
 if(profileMode==='401')return Response.json({errorCode:'024'},{status:401});
 return Response.json({resultcode:'00',response:{id:'fake-member'}});
 }
 assert.match(url,/^https:\/\/openapi\.naver\.com\/v1\/cafe\/(31353120\/menu\/11|19801846\/menu\/125)\/articles$/);
 const outcome=outcomes.shift()??'ok';
 if(outcome==='network')throw Error('uncertain');
 if(outcome==='scope')return Response.json({errorCode:'024',errorMessage:'Scope Status Invalid : Authentication failed.'},{status:401});
 if(outcome==='blocked')return Response.json({errorCode:'999'},{status:403});
 if(outcome==='nested')return Response.json({message:{status:"500",error:{code:"999",msg:"상세 사유 확인용 Bearer "+token}}},{status:403});
 if(outcome==='nonjson')return new Response('<html>error</html>',{status:403});
 if(outcome==='nulljson')return Response.json(null,{status:403});
 if(outcome==='spam')return Response.json({errorCode:'AP005'},{status:403});
 if(outcome==='unknown')return Response.json({message:{status:200,result:{articleId:'bad'}}});
 return Response.json({message:{status:200,result:{articleId:123456}}});
};
const sampleTitle='[TEST] 한글 + & 100%';
const sampleContent='검증용 테스트\n<태그> & 100%';
function form({confirm=false,cafes=['쿠택몬','택배종사자모임'],photos=[],agreement=true,body=sampleContent}={}){
 const f=new FormData();
 f.append('title',sampleTitle);f.append('body',body);
 for(const c of cafes)f.append('cafe',c);
 for(const k of ['region','count','qualifications','contact_phone','rest','assignment','shift','company_name','representative','business_address'])f.append(k,'테스트값');
 if(agreement)f.append('agreement','yes');if(confirm)f.append('confirm','yes');
 for(const p of photos)f.append('image',p,p.name);
 return f;
}
async function call(f,options={}){
 const req=new Request(HOST+'/api/recruit/publish',{method:'POST',body:f,headers:{Origin:options.origin??HOST,...(options.nocookie?{}:{Cookie:'__Host-recruit_session='+sid})}});
 const res=await onRequestPost({request:req,env:{...env,...options.env}});return {status:res.status,data:await res.json()};
}
let tests=0;
function check(label){tests++;console.log('PASS '+label);requests=[];profileMode='ok';outcomes=[];dbRow=row;}
let r=await call(form());assert.equal(r.data.mode,'validation-only');assert.equal(r.data.naverProfileVerified,true);assert.equal(r.data.cafeWriteVerified,false);assert.equal(requests.length,1);check('validation calls profile only, no cafe write');
r=await call(form({confirm:true}),{env:{RECRUIT_PUBLISH_ENABLED:'false'}});assert.equal(r.data.publishingEnabled,false);assert.equal(requests.length,1);check('closed publishing flag does not post');
r=await call(form({confirm:true,agreement:false}));assert.equal(r.status,400);assert.equal(requests.length,0);check('mandatory consent enforced');
r=await call(form({confirm:true,cafes:['unknown']}));assert.equal(r.status,400);assert.equal(requests.length,0);check('unexpected cafe blocked');
r=await call(form({confirm:true}),{origin:'https://example.invalid'});assert.equal(r.status,403);assert.equal(requests.length,0);check('foreign origin blocked');
r=await call(form({confirm:true}),{nocookie:true});assert.equal(r.status,401);assert.equal(requests.length,0);check('missing session blocked');
dbRow=null;r=await call(form({confirm:true}));assert.equal(r.status,401);assert.equal(requests.length,0);check('expired session blocked');
profileMode='401';r=await call(form({confirm:true}));assert.equal(r.data.error,'naver_token_rejected');assert.equal(requests.length,1);check('invalid upstream token blocked before posting');
profileMode='network';r=await call(form({confirm:true}));assert.equal(r.data.error,'naver_profile_unavailable');assert.equal(requests.length,1);check('unavailable profile blocked before posting');
r=await call(form({confirm:true}));assert.equal(r.data.results.length,2);assert.equal(r.data.results[0].articleId,'123456');assert.match(r.data.results[1].articleUrl,/19801846\/articles\/123456$/);
for(const {options} of requests.slice(1)){
 assert.ok(options.body instanceof URLSearchParams);
 const wire=options.body.toString();
 // Legacy cafe API first reads the form using MS949, then decodes the UTF-8 text.
 // The outer form must contain %25 (encoded percent), not raw UTF-8 Korean bytes.
 assert.match(wire,/%25ED%2595%259C%25EA%25B8%2580/);
 const parsed=new URLSearchParams(wire);
 assert.equal(parsed.get('subject'),encodeURIComponent(sampleTitle));
 assert.equal(decodeURIComponent(parsed.get('subject')),sampleTitle);
 assert.ok(decodeURIComponent(parsed.get('content')).startsWith('검증용 테스트<br>&lt;태그&gt; &amp; 100%'));
}
assert.match(decodeURIComponent(requests[1].options.body.get('content')),/모집지역/);assert.match(decodeURIComponent(requests[2].options.body.get('content')),/https:\/\/cafe.naver.com\/number114/);assert.ok(!decodeURIComponent(requests[2].options.body.get('content')).includes('모집지역'));check('double URL encoding on wire, Korean title/body, special characters, separate cafe footer and URLs');
r=await call(form({confirm:true}));
const [kutakHtml,taxHtml]=requests.slice(1).map(({options})=>decodeURIComponent(options.body.get('content')));
assert.ok(!kutakHtml.includes("font-size:15px")&&!kutakHtml.includes("#087fcb"));
assert.ok(taxHtml.startsWith("검증용 테스트<br>&lt;태그&gt; &amp; 100%<br><br><span style='font-size:15px;line-height:26px'>"));
const links=[...taxHtml.matchAll(/<a href='([^']+)' style='font-size:15px;color:#087fcb'>([^<]+)<\/a>/g)];
assert.equal(links.length,4);
assert.deepEqual(links.map(x=>x[1]),['https://cafe.naver.com/number114','https://cafe.naver.com/gullivertravel','https://cafe.naver.com/onetonman','https://cafe.naver.com/01027922699']);
assert.ok(links.every(x=>x[1]===x[2]));
assert.ok(taxHtml.endsWith('쿠팡기사카페, 택배계약</span>'));
assert.equal((taxHtml.match(/<span style=/g)||[]).length,1);
assert.ok(!taxHtml.includes('style="'));
check('delivery-community-only footer font, line height, link color, single quotes and unchanged URLs');
const photo1=new File(['abc'],'one.png',{type:'image/png'}),photo2=new File(['abc'],'two.jpg',{type:'image/jpeg'});
for(const photos of [[photo1],[photo1,photo2],Array.from({length:10},(_,i)=>new File(['abc'],i+'.png',{type:'image/png'}))]){
 r=await call(form({confirm:true,photos}));assert.deepEqual(r.data.results.map(x=>x.status),['success','success']);
 assert.equal(requests.length,3);
 for(const [i,{options}] of requests.slice(1).entries()){
  assert.ok(options.body instanceof FormData);assert.equal(decodeURIComponent(options.body.get('subject')),sampleTitle);
  const html=decodeURIComponent(options.body.get('content'));
  assert.ok(html.startsWith('검증용 테스트<br>&lt;태그&gt; &amp; 100%<br><br>'));
  assert.doesNotMatch(html,/<img\b|src\s*=\s*['"]?#[0-9]/i);
  assert.deepEqual(options.body.getAll('image').map(f=>[f.name,f.type,f.size]),photos.map(f=>[f.name,f.type,f.size]));
  assert.ok(i===0?html.includes('모집지역'):html.includes("화물인 : <a href='https://cafe.naver.com/number114' style='font-size:15px;color:#087fcb'>"));
 }
 check('photo multipart '+photos.length+' attachments, no broken HTML placeholders, correct footer and order');
}
r=await call(form({confirm:true,photos:[photo1],body:''}));assert.equal(r.data.results.length,2);
for(const {options} of requests.slice(1)){assert.equal(options.body.getAll('image').length,1);assert.ok(decodeURIComponent(options.body.get('content')).startsWith('자세한 모집 내용은 첨부 이미지를 확인해 주세요.'));assert.doesNotMatch(decodeURIComponent(options.body.get('content')),/<img\b/i);}
check('image-only post uses fallback text and no duplicate placeholder');
r=await call(form({confirm:true,photos:[new File([],'empty.png',{type:'image/png'})]}));assert.equal(r.status,400);assert.equal(requests.length,0);check('empty image blocked');
r=await call(form({confirm:true,cafes:['택배종사자모임'],agreement:false}));assert.equal(r.data.results.length,1);assert.equal(requests.length,2);check('delivery community single cafe independent');
outcomes=['scope','scope'];r=await call(form({confirm:true}));assert.deepEqual(r.data.results.map(x=>[x.status,x.errorCode]),[['failed','024'],['failed','024']]);assert.ok(r.data.results.every(x=>x.articleUrl===null));check('scope failure distinct from success, no link');
outcomes=['ok','network'];r=await call(form({confirm:true}));assert.deepEqual(r.data.results.map(x=>x.status),['success','unknown']);assert.equal(requests.length,3);check('partial and uncertain results, no automatic retry');
outcomes=['unknown'];r=await call(form({confirm:true,cafes:['쿠택몬']}));assert.equal(r.data.results[0].status,'unknown');assert.equal(r.data.results[0].articleUrl,null);check('malformed article id no false success');
outcomes=['ok','blocked'];r=await call(form({confirm:true}));assert.deepEqual(r.data.results.map(x=>[x.status,x.errorCode]),[['success',null],['unknown','999']]);assert.equal(requests.length,3);check('403/999 is uncertain, never auto-retry successful or blocked destination');
outcomes=['spam'];r=await call(form({confirm:true,cafes:['택배종사자모임']}));assert.equal(r.data.results[0].status,'unknown');assert.equal(r.data.results[0].errorCode,'AP005');assert.equal(requests.length,2);check('spam hold is uncertain and not retried');
outcomes=['nested'];r=await call(form({confirm:true,cafes:['택배종사자모임']}));assert.equal(r.data.results[0].status,'unknown');assert.equal(r.data.results[0].http,403);assert.equal(r.data.results[0].errorCode,'999');assert.match(r.data.results[0].errorMessage,/상세 사유 확인용/);assert.ok(!JSON.stringify(r.data).includes(token));assert.equal(requests.length,2);check('documented nested error.msg retained; token redacted; no retry');
for(const outcome of ['nonjson','nulljson']){requests=[];outcomes=[outcome];r=await call(form({confirm:true,cafes:['택배종사자모임']}));assert.equal(r.data.results[0].status,'unknown');assert.equal(r.data.results[0].http,403);assert.equal(r.data.results[0].articleUrl,null);assert.equal(requests.length,2);assert.ok(!JSON.stringify(r.data).includes('<html>'));}check('invalid provider payload retains HTTP status, not raw body; no retry');
r=await call(form({confirm:true,cafes:['택배종사자모임']}));const wireNow=requests[1].options.body.toString(),encodedFields=new URLSearchParams(wireNow),decodedTitle=decodeURIComponent(encodedFields.get('subject')),decodedBody=decodeURIComponent(encodedFields.get('content'));const oldWire=new URLSearchParams({subject:decodedTitle,content:decodedBody}).toString();assert.notEqual(oldWire,wireNow);assert.ok(wireNow.length>oldWire.length);assert.equal(decodedTitle,sampleTitle);assert.equal((decodedBody.match(/<a href=/g)||[]).length,4);assert.equal((decodedBody.match(/<a href='https:\/\/cafe\.naver\.com\/[^']+' style='font-size:15px;color:#087fcb'>/g)||[]).length,4);assert.ok(!decodedBody.includes('<a href="'));assert.ok(decodedBody.startsWith('검증용 테스트'));const expected=new URLSearchParams({subject:encodeURIComponent(sampleTitle),content:encodeURIComponent(decodedBody)}).toString();assert.equal(wireNow,expected);console.log('INFO synthetic first single encoding bytes='+oldWire.length+'; current double encoding bytes='+wireNow.length);check('offline original-vs-current wire comparison; 4 links and title/body intact');
const sessionReq=new Request(HOST+'/api/naver/session',{headers:{Cookie:'__Host-recruit_session='+sid}});
let res=await onRequestGet({request:sessionReq,env,params:{action:'session'}});const state=await res.json();assert.equal(state.authenticated,true);assert.equal(state.publishingEnabled,true);assert.equal(state.remembered,false);assert.match(state.sessionTag,/^[a-f0-9]{64}$/);assert.equal(state.expiresAt,row.expires_at);check('session reports actual publishing flag');
for(const query of ['','?reauth=1']){
 res=await onRequestGet({request:new Request(HOST+'/api/naver/login'+query),env,params:{action:'login'}});
 const u=new URL(res.headers.get('Location'));assert.equal(u.searchParams.get('redirect_uri'),HOST+'/api/naver/callback');
 assert.equal(u.searchParams.get('auth_type'),query?'reauthenticate':null);
 assert.ok(/^[a-f0-9]{64}$/.test(u.searchParams.get('state')));
}
check('login host, callback and optional secure reauthentication unchanged');
console.log(tests+' tests passed; all network calls simulated');
