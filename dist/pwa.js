'use strict';
(()=>{const $=id=>document.getElementById(id),base=new URL('./',location.href),status=$('offlineStatus');let prompt=null;let busy=false;
const say=t=>{if(status)status.textContent=t;};const isInstalled=()=>matchMedia('(display-mode: standalone)').matches||navigator.standalone===true;
window.addEventListener('beforeinstallprompt',e=>{e.preventDefault();prompt=e;});window.addEventListener('appinstalled',()=>{prompt=null;$('install').textContent='Installed';});
$('install').onclick=async()=>{if(isInstalled()){say('The arcade is already installed.');return;}if(prompt){await prompt.prompt();await prompt.userChoice;prompt=null;return;}say(/iPad|iPhone|iPod/.test(navigator.userAgent)||navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1?'In Safari, tap Share, then Add to Home Screen.':'Open your browser menu and choose Install app or Add to Home screen.');$('offlineStatus').scrollIntoView({block:'nearest'});};
if(isInstalled())$('install').textContent='Installed';
const shell=['./','index.html','style.css','catalogue.js','app.js','pwa.js','manifest.webmanifest','icons/192.png','icons/512.png','icons/180.png','policy.html','downloads.html'];
const original=['games/play.html','games/game.js','games/game.css','licenses/MIT.txt'];
const neon=['games/imports/neon-bay/index.html','games/imports/neon-bay/vendor/three.bundle.js',...['core','world','worldmesh','vehicle','traffic','police','hud','game'].map(x=>'games/imports/neon-bay/src/'+x+'.js')];
function assets(g){return [...new Set([g.entry.split('?')[0],g.licenseFile,...(g.origin==='original'?original:g.id==='neon-bay'?neon:(g.offlineAssets||[]))])];}
async function ready(){if(!('serviceWorker'in navigator)||!('caches'in window))throw Error('Offline storage is not available in this browser.');await navigator.serviceWorker.register(new URL('sw.js',base));return navigator.serviceWorker.ready;}
const registration=ready().catch(e=>{say(e.message);return null;});
async function store(g){const reg=await registration;if(!reg)throw Error('Offline storage is unavailable.');const c=await caches.open('hero-arcade-game-v1-'+g.id);try{await c.addAll(assets(g).map(x=>new URL(x,base).href));}catch(e){await caches.delete('hero-arcade-game-v1-'+g.id);throw e;}}
async function count(){if(!('caches'in window))return;const keys=await caches.keys();const n=window.ARCADE_CATALOGUE.filter(g=>g.origin==='original'&&keys.includes('hero-arcade-game-v1-'+g.id)).length;return n;}
async function work(fn){if(busy)return;busy=true;try{await fn();}catch(e){say('Offline save failed: '+e.message);}finally{busy=false;}}
$('saveAll').onclick=()=>work(async()=>{let n=0;const eligible=window.ARCADE_CATALOGUE.filter(g=>g.origin==='original');for(const g of eligible){say('Saving '+(n+1)+' of '+eligible.length+': '+g.title);await store(g);n++;}say(n+' games saved on this device. Test offline before travelling.');});
$('saveGame').onclick=()=>work(async()=>{const g=window.arcadeCurrent;if(!g||g.origin!=='original')return;await store(g);say(g.title+' saved for offline play.');$('saveGame').textContent='Saved offline';});
$('clearOffline').onclick=()=>work(async()=>{for(const k of await caches.keys())if(k.startsWith('hero-arcade-game-v1-'))await caches.delete(k);say('Offline games removed. Your favourites are unchanged.');});
$('copyGame').onclick=async()=>{try{await navigator.clipboard.writeText(location.href);$('copyGame').textContent='Copied';}catch{say('Game link: '+location.href);}};
$('player').addEventListener('close',()=>{$('saveGame').textContent='Save offline';$('copyGame').textContent='Copy game link';});
registration.then(async r=>{if(r&&!busy){const n=await count();say((n||0)+' games saved for offline play. Device storage may be cleared by the operating system.');}});
})();
