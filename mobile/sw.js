const CACHE='cfw-mobile-shell-v10';
const ASSETS=['./','./index.html','./ui/f7-ui.css','./ui/f7-ui.js','./stickers.js','./net.js','./call.js','./app.js','./manifest.webmanifest','./assets/app-icon-128.png','./assets/mascot-bubble-whale.png','./assets/mascot-whale-hero.jpg','./assets/space-cover-day.jpg','./assets/space-cover-night.jpg','./assets/empty-ocean-whale.jpg'];
const IS_NATIVE_ASSET_HOST=self.location&&self.location.hostname==='appassets.androidplatform.net';
self.addEventListener('install',event=>{
  if(IS_NATIVE_ASSET_HOST){
    event.waitUntil(self.skipWaiting());
    return;
  }
  event.waitUntil(caches.open(CACHE).then(cache=>cache.addAll(ASSETS)).then(()=>self.skipWaiting()));
});
self.addEventListener('activate',event=>{
  if(IS_NATIVE_ASSET_HOST){
    event.waitUntil(
      caches.keys().then(keys=>{
        const hadOldShell=keys.some(k=>String(k||'').startsWith('cfw-mobile-shell-'));
        return Promise.all(keys.map(k=>caches.delete(k)))
          .then(()=>self.registration.unregister())
          .then(()=>self.clients.claim().catch(()=>{}))
          .then(()=>{
            if(!hadOldShell)return;
            return self.clients.matchAll({type:'window',includeUncontrolled:true}).then(cs=>Promise.all(cs.map(c=>Promise.resolve().then(()=>c.navigate(c.url)).catch(()=>{}))));
          });
      }).catch(()=>{})
    );
    return;
  }
  event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(key=>key!==CACHE).map(key=>caches.delete(key)))).then(()=>self.clients.claim()));
});
self.addEventListener('fetch',event=>{
  if(IS_NATIVE_ASSET_HOST)return;
  if(event.request.method!=='GET')return;
  const url=new URL(event.request.url);
  // 严禁缓存任何跨源接口或动态 /registry /signal /relay /health 响应！仅对同源静态外壳采用 Network-First 兜底缓存，防止升级后滞留旧 JS
  if(url.origin!==self.location.origin)return;
  if(url.pathname.startsWith('/registry/')||url.pathname.startsWith('/signal/')||url.pathname.startsWith('/relay/')||url.pathname==='/health')return;
  event.respondWith(fetch(event.request).then(response=>{
    if(response&&response.ok&&response.type==='basic'){
      const copy=response.clone();
      caches.open(CACHE).then(cache=>cache.put(event.request,copy));
    }
    return response;
  }).catch(()=>caches.match(event.request).then(cached=>cached||caches.match('./index.html'))));
});
