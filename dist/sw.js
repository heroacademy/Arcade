'use strict';
const SHELL='hero-arcade-shell-v5',PREFIX='hero-arcade-game-v1-',BASE=self.registration.scope;
const FILES=['./','index.html','style.css','catalogue.js','app.js','pwa.js','manifest.webmanifest','icons/192.png','icons/512.png','icons/180.png','policy.html','downloads.html','retro.html'];
self.addEventListener('install',e=>e.waitUntil(caches.open(SHELL).then(c=>c.addAll(FILES.map(x=>new URL(x,BASE).href))).then(()=>self.skipWaiting())));
self.addEventListener('activate',e=>e.waitUntil((async()=>{for(const k of await caches.keys())if(k.startsWith('hero-arcade-shell-')&&k!==SHELL)await caches.delete(k);await self.clients.claim();})()));
self.addEventListener('fetch',e=>{const r=e.request,u=new URL(r.url);if(r.method!=='GET'||!r.url.startsWith(BASE)||u.origin!==new URL(BASE).origin)return;
e.respondWith((async()=>{try{const response=await fetch(r);if(response.ok)return response;return response;}catch{const exact=await caches.match(r.url);if(exact)return exact;u.search='';u.hash='';const cached=await caches.match(u.href);if(cached)return cached;if(r.mode==='navigate'&&u.href===BASE)return (await caches.match(new URL('index.html',BASE).href))||Response.error();return new Response('Not saved for offline play.',{status:503,headers:{'Content-Type':'text/plain'}});}})());});
