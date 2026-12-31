const CACHE_NAME="kutekmon-pwa-v9";
const CORE=["./korea-map-data.js","./mobile-job-links.js","./manifest.webmanifest","./icon.svg"];
const allowed=new Set(CORE.map(p=>new URL(p,self.registration.scope).href));
self.addEventListener("install",e=>e.waitUntil(caches.open(CACHE_NAME).then(c=>c.addAll(CORE)).then(()=>self.skipWaiting())));
self.addEventListener("activate",e=>e.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith("kutekmon-")&&k!==CACHE_NAME).map(k=>caches.delete(k)))).then(()=>self.clients.claim())));
self.addEventListener("fetch",e=>{
 if(e.request.method!=="GET"||!allowed.has(e.request.url))return;
 e.respondWith(fetch(e.request).then(async r=>{if(r.ok){try{await (await caches.open(CACHE_NAME)).put(e.request,r.clone());}catch{}}return r;}).catch(async()=>await caches.match(e.request)||Response.error()));
});

/* Explicit server push diagnostic. No background account/job data is fetched. */
self.addEventListener("message",e=>{if(e.data==="kutakmon-push-test-ready"&&e.ports?.[0])e.ports[0].postMessage("ready");});
self.addEventListener("push",e=>{
 e.waitUntil(self.registration.showNotification("쿠택몬 · 서버 푸시 테스트",{body:"서버에서 보낸 알림입니다. 실제 구인·채용 알림은 아닙니다.",icon:"/icon.svg",lang:"ko",tag:"kutakmon-server-push-test",renotify:true,silent:false,vibrate:[200,100,200],data:{test:true}}));
});
self.addEventListener("notificationclick",e=>{
 if(e.notification.tag!=="kutakmon-server-push-test")return;
 e.notification.close();
 e.waitUntil((async()=>{const url=new URL("/?app=mobile&view=alerts",self.registration.scope).href;const windows=await self.clients.matchAll({type:"window",includeUncontrolled:true});for(const w of windows){if(w.url===url){await w.focus();return;}}await self.clients.openWindow(url);})());
});
