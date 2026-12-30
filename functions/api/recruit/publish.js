const HOST="https://recruit-posting-test.pages.dev";
const targets={"쿠택몬":"31353120/menu/11","택배종사자모임":"19801846/menu/125"};
const enc=new TextEncoder();
const json=(v,status=200)=>new Response(JSON.stringify(v),{status,headers:{"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store"}});
const escapeHtml=s=>s.replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const fields=[["region","모집지역"],["count","모집인원"],["qualifications","자격요건"],["contact_phone","상담전화"],["rest","휴무일수"],["assignment","고정/백업"],["shift","주간,야간"],["company_name","회사명"],["representative","대표자명"],["business_address","사업장 주소"]];
const rules=["당사는 CLS의 1차 벤더사이며 구직자에게 소개비,알선비등 선불금 명목의 금전요구를 하지않으며, 해당사항 피해자 발생시 업체명 공개에 동의 합니다.","당사는 허위과장광고를 하지않으며 구직자의 차량구입은 관여하지 않습니다.","당사는 당사와 합의되지 않은 기사의 일방적 업무거부 (노쇼)등 외에는 용차비를 청구하지 않습니다.","당사는 용차비 청구시 해당내역을 기사에게 투명히 공개하며 지급단가 외의 추가금액만 청구 합니다.","당사는 계약시 지정된 수수료 지급일을 반드시 준수합니다.","당사는 계약사항 위반시 불필요한 위약금은 청구 하지 않으며 노쇼,선동,무고등으로 인한 합의되지 아니한 당사의 피해는 민.형사상의 조치에 따라 미지급 대금을 차감할수있으니 성실한 근무를 요청 합니다.","당사는 고용노동부의 직업안정법을 준수합니다."];
function formatKutak(f){const values=fields.map(([k,l])=>[l,String(f.get(k)||"").trim()]);if(values.some(([l,v])=>!v||v.length>500||/[\r\n]/.test(v))||f.get("agreement")!=="yes")return null;return ["<공고게재시 필수입력>","","★구직자의 안심을 위하여 필수정보를 꼭! 입력해주세요★","",...values.slice(0,7).map(([l,v])=>"◎ "+l+" : "+v),"","<쿠택몬 안심 기업 정보>","",...values.slice(7).map(([l,v])=>"◎ "+l+" : "+v),"","<쿠택몬 안심업체 필수 준수사항>",...rules.map(r=>"- "+r).join("\n\n").split("\n")].join("\n");}
const adBody=body=>body||"자세한 모집 내용은 첨부 이미지를 확인해 주세요.";
const bodyText=(body,footer)=>[adBody(body),footer].filter(Boolean).join('\n\n');
function contentHtml(body,footer,files){const esc=t=>escapeHtml(t).replace(/\r?\n/g,'<br>');return [esc(adBody(body)),files.map((_,i)=>'<img src="#'+i+'" />').join('<br>'),footer?esc(footer):''].filter(Boolean).join('<br><br>');}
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
 const kutak=cafes.includes("쿠택몬")?formatKutak(f):null;
 if(cafes.includes("쿠택몬")&&!kutak)return json({error:"쿠택몬 필수 정보 및 준수사항 동의 필요"},400);
 if(env.RECRUIT_PUBLISH_ENABLED!=="true"||f.get("confirm")!=="yes")return json({mode:"validation-only",cafes,images:files.length,valid:true,previews:cafes.map(cafe=>({cafe,body:bodyText(body,cafe==="쿠택몬"?kutak:null)}))});
 if(f.get("confirm")!=="yes")return json({error:"confirmation required"},400);
 const bytes=Uint8Array.from(atob(row.encrypted_token),c=>c.charCodeAt(0));
 const key=await crypto.subtle.importKey("raw",await crypto.subtle.digest("SHA-256",enc.encode(env.SESSION_ENCRYPTION_KEY)),{name:"AES-GCM"},false,["decrypt"]);
 const token=new TextDecoder().decode(await crypto.subtle.decrypt({name:"AES-GCM",iv:bytes.slice(0,12),additionalData:enc.encode(id)},key,bytes.slice(12)));
 const results=[];
 for(const cafe of cafes){
 try{
 const data=new FormData();data.append("subject",encodeURIComponent(title));data.append("content",encodeURIComponent(contentHtml(body,cafe==="쿠택몬"?kutak:null,files)));for(const file of files)data.append("image",file,file.name);
 const res=await fetch("https://openapi.naver.com/v1/cafe/"+targets[cafe]+"/articles",{method:"POST",headers:{Authorization:"Bearer "+token},body:data,redirect:"error"});
 const out=await res.json();const article=out.message?.result;const ok=res.ok&&String(out.message?.status)==="200"&&!!article?.articleId;
 results.push({cafe,status:ok?"success":res.status>=500||res.ok?"unknown":"failed",http:res.status,articleId:ok?article.articleId:null,errorCode:ok?null:String(out.errorCode||out.message?.error?.code||out.message?.status||"").replace(/[^a-zA-Z0-9_-]/g,"").slice(0,80),errorMessage:ok?null:String(out.errorMessage||out.message?.error?.message||out.message?.message||"").replace(/Bearer\s+\S+/gi,"[redacted]").split(token).join("[redacted]").slice(0,300)});
 }catch{results.push({cafe,status:"unknown"});}
 }
 return json({results});
 }catch{return json({error:"request failed"},500);}
}
