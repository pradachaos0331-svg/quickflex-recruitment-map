const CACHE_NAME="kutekmon-pwa-v9";
const CORE=["./korea-map-data.js","./mobile-job-links.js","./manifest.webmanifest","./icon.svg"];
const allowed=new Set(CORE.map(p=>new URL(p,self.registration.scope).href));
self.addEventListener("install",e=>e.waitUntil(caches.open(CACHE_NAME).then(c=>c.addAll(CORE)).then(()=>self.skipWaiting())));
self.addEventListener("activate",e=>e.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith("kutekmon-")&&k!==CACHE_NAME).map(k=>caches.delete(k)))).then(()=>self.clients.claim())));
self.addEventListener("fetch",e=>{
 if(e.request.method!=="GET"||!allowed.has(e.request.url))return;
 e.respondWith(fetch(e.request).then(async r=>{if(r.ok){try{await (await caches.open(CACHE_NAME)).put(e.request,r.clone());}catch{}}return r;}).catch(async()=>await caches.match(e.request)||Response.error()));
});
