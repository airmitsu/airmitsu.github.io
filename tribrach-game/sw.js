const scope = new URL(self.registration.scope);
const version = '41';
const cachePrefix = `tribrach-${scope.pathname}-`;
const cacheName = `${cachePrefix}v${version}`;
const home = new URL('./',scope).href;
const index = new URL('./index.html',scope).href;
const assetUrls = [
  'style.css','game.js','model.mjs','history.mjs',
  'manifest.webmanifest','icon-192.png','icon-512.png'
].map(file=>new URL(file,scope).href);
const releaseUrls=[home,index,...assetUrls.map(url=>`${url}?v=${version}`)];

self.addEventListener('install',event=>{
  const requests=releaseUrls.map(url=>new Request(url,{cache:'reload'}));
  event.waitUntil(caches.open(cacheName).then(cache=>cache.addAll(requests)).then(()=>self.skipWaiting()));
});

self.addEventListener('activate',event=>{
  event.waitUntil(caches.keys().then(keys=>Promise.all(keys
    .filter(key=>key.startsWith(cachePrefix) && key!==cacheName)
    .map(key=>caches.delete(key)))).then(()=>self.clients.claim()));
});

async function networkFirst(request,fallbackUrl) {
  let response;
  try {
    response=await fetch(request,{cache:'no-cache'});
    if(response.ok || response.status<500) return response;
  } catch {
    // Continue with the installed release when offline.
  }
  const cache=await caches.open(cacheName);
  return await cache.match(request) ?? await cache.match(fallbackUrl) ?? response ?? Response.error();
}

self.addEventListener('fetch',event=>{
  const request=event.request;
  if(request.method!=='GET') return;
  const url=new URL(request.url);
  url.search='';
  if(request.mode==='navigate' && (url.href===home || url.href===index)) {
    event.respondWith(networkFirst(request,index));
    return;
  }
  if(assetUrls.includes(url.href)) {
    event.respondWith(networkFirst(request,`${url.href}?v=${version}`));
  }
});
