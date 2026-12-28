// Pure formatting helper for future publishing integration. No network or database access.
export function composeArticle(body, footer, count) {
 if(!Number.isInteger(count)||count<0||count>10)throw new Error("invalid image count");
 const escape=s=>String(s||"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c])).replace(/\r?\n/g,"<br>");
 return [escape(body),...Array.from({length:count},(_,i)=>'<img src="#'+i+'" />'),escape(footer)].filter(Boolean).join("<br><br>");
}
