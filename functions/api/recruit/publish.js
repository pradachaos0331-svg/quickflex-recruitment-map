const HOST="https://recruit-posting-test.pages.dev";
const targets={"쿠택몬":"31353120/menu/11","택배종사자모임":"19801846/menu/125"};
const enc=new TextEncoder();
const json=(v,status=200)=>new Response(JSON.stringify(v),{status,headers:{"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store"}});
const escapeHtml=s=>s.replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
export async function onRequestPost({request,env}){
 if(new URL(request.url).origin!==HOST||request.headers.get("Origin")!==HOST)return json({error:"forbidden"},403);
 if(!env.AUTH_DB||!env.SESSION_ENCRYPTION_KEY)return json({error:"configuration"},503);
 try{
 const sid=request.headers.get("Cookie")?.match(/(?:^|;\s*)__Host-recruit_session=([a-f0-9]{64})(?:;|$)/)?.[1];
 if(!sid)return json({error:"login required"},401);
 const id=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",enc.encode(sid))),x=>x.toString(16).padStart(2,"0")).join("");
 const row=await env.AUTH_DB.prepare("SELECT encrypted_token FROM auth_sessions WHERE session_hash=? AND expires_at>?").bind(id,Date.now()).first();
 if(!row)return json({error:"login required"},401);
 const size=Number(request.headers.get("Content-Length"));if(size>21*1024*1024)return json({error:"too large"},413);
 const f=await request.formData(),title=String(f.get("title")||"").trim(),body=String(f.get("body")||"").trim(),cafes=[...new Set(f.getAll("cafe"))],files=f.getAll("image");
 if(!title||title.length>100||body.length>30000||(!body&&!files.length)||!cafes.length||cafes.some(c=>!Object.hasOwn(targets,c))||files.length>10||files.some(x=>!(x instanceof File)||!["image/jpeg","image/png","image/gif"].includes(x.type)||!x.size||x.size>5*1024*1024)||files.reduce((a,x)=>a+x.size,0)>20*1024*1024)return json({error:"invalid input"},400);
 if(env.RECRUIT_PUBLISH_ENABLED!=="true")return json({mode:"validation-only",cafes,images:files.length,valid:true});
 if(f.get("confirm")!=="yes")return json({error:"confirmation required"},400);
 const bytes=Uint8Array.from(atob(row.encrypted_token),c=>c.charCodeAt(0));
 const key=await crypto.subtle.importKey("raw",await crypto.subtle.digest("SHA-256",enc.encode(env.SESSION_ENCRYPTION_KEY)),{name:"AES-GCM"},false,["decrypt"]);
 const token=new TextDecoder().decode(await crypto.subtle.decrypt({name:"AES-GCM",iv:bytes.slice(0,12),additionalData:enc.encode(id)},key,bytes.slice(12)));
 const results=[];
 for(const cafe of cafes){
 try{
 const data=new FormData();data.append("subject",encodeURIComponent(title));data.append("content",encodeURIComponent(escapeHtml(body||"자세한 모집 내용은 첨부 이미지를 확인해 주세요.").replace(/\r?\n/g,"<br>")+files.map((_,i)=>'<br><img src="#'+i+'" />').join("")));for(const file of files)data.append("image",file,file.name);
 const res=await fetch("https://openapi.naver.com/v1/cafe/"+targets[cafe]+"/articles",{method:"POST",headers:{Authorization:"Bearer "+token},body:data,redirect:"error"});
 const out=await res.json();const article=out.message?.result;const ok=res.ok&&String(out.message?.status)==="200"&&!!article?.articleId;
 results.push({cafe,status:ok?"success":res.status>=500||res.ok?"unknown":"failed",http:res.status,articleId:ok?article.articleId:null});
 }catch{results.push({cafe,status:"unknown"});}
 }
 return json({results});
 }catch{return json({error:"request failed"},500);}
}
