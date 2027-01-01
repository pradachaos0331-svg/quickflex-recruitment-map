import {HOST,configured,loadSession,verifiedSession,sessionError,sameSession} from "../../_lib/naver-session.js";
const targets={"쿠택몬":"31353120/menu/11","택배종사자모임":"19801846/menu/125"};
const json=(v,status=200)=>new Response(JSON.stringify(v),{status,headers:{"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store"}});
// The documented Cafe error envelope uses message.error.msg (not only .message).
// Keep error detail for the requesting member only; never expose an entire response or secret token.
function providerMessage(out,token){
 const value=[out.errorMessage,out.message?.error?.msg,out.message?.error?.message,out.message?.message,out.error?.msg,out.error?.message,out.msg].find(v=>typeof v==="string"&&v.trim());
 return value?value.split(token).join("[redacted]").replace(/Bearer\s+\S+/gi,"[redacted]").replace(/[\u0000-\u001f\u007f]/g," ").trim().slice(0,300):"";
}
const escapeHtml=s=>s.replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const fields=[["region","모집지역"],["count","모집인원"],["qualifications","자격요건"],["contact_phone","상담전화"],["rest","휴무일수"],["assignment","고정/백업"],["shift","주간,야간"],["company_name","회사명"],["representative","대표자명"],["business_address","사업장 주소"]];
const rules=["당사는 CLS의 1차 벤더사이며 구직자에게 소개비,알선비등 선불금 명목의 금전요구를 하지않으며, 해당사항 피해자 발생시 업체명 공개에 동의 합니다.","당사는 허위과장광고를 하지않으며 구직자의 차량구입은 관여하지 않습니다.","당사는 당사와 합의되지 않은 기사의 일방적 업무거부 (노쇼)등 외에는 용차비를 청구하지 않습니다.","당사는 용차비 청구시 해당내역을 기사에게 투명히 공개하며 지급단가 외의 추가금액만 청구 합니다.","당사는 계약시 지정된 수수료 지급일을 반드시 준수합니다.","당사는 계약사항 위반시 불필요한 위약금은 청구 하지 않으며 노쇼,선동,무고등으로 인한 합의되지 아니한 당사의 피해는 민.형사상의 조치에 따라 미지급 대금을 차감할수있으니 성실한 근무를 요청 합니다.","당사는 고용노동부의 직업안정법을 준수합니다."];
function formatKutak(f){const values=fields.map(([k,l])=>[l,String(f.get(k)||"").trim()]);if(values.some(([l,v])=>!v||v.length>500||/[\r\n]/.test(v))||f.get("agreement")!=="yes")return null;return ["<공고게재시 필수입력>","","★구직자의 안심을 위하여 필수정보를 꼭! 입력해주세요★","",...values.slice(0,7).map(([l,v])=>"◎ "+l+" : "+v),"","<쿠택몬 안심 기업 정보>","",...values.slice(7).map(([l,v])=>"◎ "+l+" : "+v),"","<쿠택몬 안심업체 필수 준수사항>",...rules.map(r=>"- "+r).join("\n\n").split("\n")].join("\n");}
const taxLinks=[["화물인","https://cafe.naver.com/number114"],["쿠팡기사카페","https://cafe.naver.com/gullivertravel"],["일톤맨-1톤화물종사자모임","https://cafe.naver.com/onetonman"],["전기화물차동호회","https://cafe.naver.com/01027922699"]];
const taxKeywords="택배기사 택배종사자 택배기사소통 택배구인구직 택배카페 쿠팡퀵플렉스 지입사기예방 택배노하우 택배정보공유 일톤 일톤클럽 봉고 포터 택배배달 배달세상 배달대행 택배배송 택배어플 택배노조 택배기사모집 택배기사수입 택배기사월급 택배기사카페 택배기사정보 택배차 택배노조 택배조회 내장탑 저상탑 하이탑 전기화물차 생수배달 생수택배 운전직 1톤화물차 씨제이대한통운 오네 라우트 롯데택배 한진택배 택배기사구인구직 영운모 기업물류 마트배송 택배용차 쿠팡용차 마트용차 윙바디 카고 내장탑 식자제배송 지입 배넘버 영업용넘버 용달넘버 개별화물 개인화물 마켓컬리 지입회사 용달협회 대리운전 대리기사 택배기사모집 택배후기 쿠팡친구 택린이 택배입문 택배기사입문 전국택배구인구직 전택구 화물운송종사자자격증 쿠친 퀵플 쿠팡종사자 로켓배송 택배집화 집하 택배박스 쿠팡캠프 쿠팡생수배송 아바사자 택배후기 쿠팡친구 택배스케너 택배노조 / 배민 배달의민족 요기요 쿠팡이츠 새벽배송 새벽배달, 쿠팡기사카페, 택배계약";
const taxFooter=taxLinks.map(([name,url])=>name+" : "+url).join("\n")+"\n\n"+taxKeywords;
const footerNorm=value=>value.replace(/[\u200b\ufeff]/g,"").replace(/\s+/g,"");
function stripTaxFooter(body){
  const start=body.lastIndexOf(taxLinks[0][0]);
  return start>=0&&footerNorm(body.slice(start))===footerNorm(taxFooter)?body.slice(0,start).trimEnd():body;
}
const cafeBody=(cafe,body)=>cafe==="택배종사자모임"?stripTaxFooter(body):body;
const cafeFooter=(cafe,kutak)=>cafe==="쿠택몬"?kutak:taxFooter;
const adBody=body=>body||"자세한 모집 내용은 첨부 이미지를 확인해 주세요.";
const bodyText=(body,footer)=>[adBody(body),footer].filter(Boolean).join('\n\n');
// Cafe renders multipart image attachments above the text itself. Do not emit blog-style #0 placeholders: they appeared as broken duplicate images on both live cafes.
// Match the original delivery-community mobile footer; leave ad text and the other cafe untouched.
const taxFooterStyle='font-size:15px;line-height:26px';
const taxLinkStyle='font-size:15px;color:#087fcb';
function contentHtml(body,footer){
 const esc=t=>escapeHtml(t).replace(/\r?\n/g,'<br>');
 const footerHtml=footer===taxFooter
  ? `<span style='${taxFooterStyle}'>`+taxLinks.map(([name,url])=>esc(name)+` : <a href='${escapeHtml(url)}' style='${taxLinkStyle}'>${escapeHtml(url)}</a>`).join('<br>')+'<br><br>'+esc(taxKeywords)+'</span>'
  : footer?esc(footer):'';
 return [esc(adBody(body)),footerHtml].filter(Boolean).join('<br><br>');
}
export async function onRequestPost({request,env}){
 if(new URL(request.url).origin!==HOST||request.headers.get("Origin")!==HOST)return json({error:"forbidden"},403);
 if(!configured(env))return json({error:"configuration"},503);
 try{
 const session=await loadSession(request,env);if(!session)return json({error:"login required"},401);
 if(!sameSession(request,session,true))return json({error:"session_changed"},409);
 const size=Number(request.headers.get("Content-Length"));if(size>21*1024*1024)return json({error:"too large"},413);
 const f=await request.formData(),title=String(f.get("title")||"").trim(),body=String(f.get("body")||"").trim(),cafes=[...new Set(f.getAll("cafe"))],files=f.getAll("image");
 if(!title||title.length>100||body.length>30000||(!body&&!files.length)||!cafes.length||cafes.some(c=>!Object.hasOwn(targets,c))||files.length>10||files.some(x=>!(x instanceof File)||!["image/jpeg","image/png","image/gif"].includes(x.type)||!x.size||x.size>5*1024*1024)||files.reduce((a,x)=>a+x.size,0)>20*1024*1024)return json({error:"invalid input"},400);
 const kutak=cafes.includes("쿠택몬")?formatKutak(f):null;
 if(cafes.includes("쿠택몬")&&!kutak)return json({error:"쿠택몬 필수 정보 및 준수사항 동의 필요"},400);

 const verified=await verifiedSession(request,env,session);
 if(verified.status!=="ok"){const e=sessionError(verified);return json({error:e.error},e.status);}
 const token=verified.access;
 const authHeaders={Authorization:"Bearer "+token};
 const publishingEnabled=env.RECRUIT_PUBLISH_ENABLED==="true";
 if(!publishingEnabled||f.get("confirm")!=="yes")return json({mode:"validation-only",cafes,images:files.length,valid:true,naverProfileVerified:true,cafeWriteVerified:false,publishingEnabled,previews:cafes.map(cafe=>({cafe,body:bodyText(cafeBody(cafe,body),cafeFooter(cafe,kutak))}))});
 const results=[];
 for(const cafe of cafes){
 try{
 const content=contentHtml(cafeBody(cafe,body),cafeFooter(cafe,kutak));
 // NAVER cafe legacy API expects UTF-8 percent-encoded text inside the outer form encoding.
 // The URLSearchParams wrapper encodes percent signs a second time (ASCII-safe for MS949).
 // Multipart preserves the encoded text fields as-is, with repeated image fields.
 const data=files.length?new FormData():new URLSearchParams();
 data.append("subject",encodeURIComponent(title));
 data.append("content",encodeURIComponent(content));
 for(const file of files)data.append("image",file,file.name);
 const res=await fetch("https://openapi.naver.com/v1/cafe/"+targets[cafe]+"/articles",{method:"POST",headers:authHeaders,body:data,redirect:"error"});
 // A non-JSON provider response does not prove that no post was created.
 let out;try{out=await res.json();}catch{results.push({cafe,status:"unknown",http:res.status,articleId:null,articleUrl:null,errorCode:null,errorMessage:"네이버 응답 형식을 확인할 수 없습니다."});continue;}
 if(!out||typeof out!=="object"||Array.isArray(out)){results.push({cafe,status:"unknown",http:res.status,articleId:null,articleUrl:null,errorCode:null,errorMessage:"네이버 응답 형식을 확인할 수 없습니다."});continue;}
 const article=out.message?.result;const articleId=String(article?.articleId??"");const ok=res.ok&&String(out.message?.status)==="200"&&/^[1-9][0-9]*$/.test(articleId);
 const errorCode=ok?null:String(out.errorCode||out.message?.error?.code||out.message?.status||"").replace(/[^a-zA-Z0-9_-]/g,"").slice(0,80);
 // An unspecified 999 or spam-hold AP005 may not establish that nothing was created; never retry automatically.
 const uncertain=!ok&&(res.status>=500||res.ok||errorCode==="999"||errorCode==="AP005");
 results.push({cafe,status:ok?"success":uncertain?"unknown":"failed",http:res.status,articleId:ok?articleId:null,articleUrl:ok?"https://m.cafe.naver.com/ca-fe/web/cafes/"+targets[cafe].split("/")[0]+"/articles/"+articleId:null,errorCode,errorMessage:ok?null:providerMessage(out,token)});
 }catch{results.push({cafe,status:"unknown"});}
 }
 return json({results});
 }catch{return json({error:"request failed"},500);}
}
