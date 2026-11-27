const CACHE='cfw-mobile-shell-v9';
const ASSETS=['./','./index.html','./ui/f7-ui.css','./ui/f7-ui.js','./stickers.js','./net.js','./call.js','./app.js','./manifest.webmanifest','./assets/app-icon-128.png','./assets/mascot-bubble-whale.png','./assets/mascot-whale-hero.jpg','./assets/space-cover-day.jpg','./assets/space-cover-night.jpg','./assets/empty-ocean-whale.jpg'];
self.addEventListener('install',event=>event.waitUntil(caches.open(CACHE).then(cache=>cache.addAll(ASSETS)).then(()=>self.skipWaiting())));
self.addEventListener('activate',event=>event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(key=>key!==CACHE).map(key=>caches.delete(key)))).then(()=>self.clients.claim())));
self.addEventListener('fetch',event=>{
  if(event.request.method!=='GET')return;
  const url=new URL(event.request.url);
  // 严禁缓存任何跨源接口或动态 /registry /signal /relay /health 响应！仅缓存同源静态外壳资产
  if(url.origin!==self.location.origin)return;
  if(url.pathname.startsWith('/registry/')||url.pathname.startsWith('/signal/')||url.pathname.startsWith('/relay/')||url.pathname==='/health')return;
  event.respondWith(caches.match(event.request).then(cached=>cached||fetch(event.request).then(response=>{
    if(response&&response.ok&&response.type==='basic'){
      const copy=response.clone();
      caches.open(CACHE).then(cache=>cache.put(event.request,copy));
    }
    return response;
  }).catch(()=>caches.match('./index.html'))));
});
