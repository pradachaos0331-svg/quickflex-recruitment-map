// Future publishing integration: record only server-observed outcomes.
// Caller must supply the authenticated account hash, never a client-provided account.
export async function recordPublishResult(db, accountHash, title, cafe, result, eventId, attemptedAt) {
 if(!/^[a-f0-9]{64}$/.test(accountHash)||!["쿠택몬","택배종사자모임"].includes(cafe)||typeof title!=="string"||!title.trim()||title.length>100)throw new Error("invalid history");
 const articleId=String(result.articleId??"");
 const status=result.status==="success"&&/^\d+$/.test(articleId)?"success":result.status==="failed"?"failed":"unknown";
 await db.prepare("INSERT INTO recruit_publish_history(event_id,account_hash,title,cafe,status,article_id,attempted_at) VALUES(?,?,?,?,?,?,?) ON CONFLICT(event_id) DO NOTHING").bind(eventId,accountHash,title,cafe,status,status==="success"?articleId:null,attemptedAt).run();
}
