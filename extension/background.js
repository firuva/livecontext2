let port, state='Выключено', last='', gen=0, timer, lastSent=0;
async function context(){
  const [tab]=await browser.tabs.query({active:true,lastFocusedWindow:true});
  if(!tab || tab.incognito || !/^https?:/.test(tab.url||'')) return null;
  const host=new URL(tab.url).hostname.replace(/^www\./,'');
  let media;
  try {media=(await browser.tabs.sendMessage(tab.id,{type:'PING_STATE'})).media;}catch{}
  return {host,title:media?.title||tab.title||host,artist:media?.artist||'',paused:media?.paused,kind:media?.kind,id:tab.id};
}
function stop(reason){
  if(port) port.disconnect();
  port=null; last=''; state=reason; clearTimeout(timer);
}
async function sync(){
  const n=++gen;
  const {enabled,mode='media',hide}=await browser.storage.local.get();
  const c=enabled?await context():null;
  if(n!==gen)return;
  if(!enabled || !c || (mode==='media'&&(!c.kind||c.paused))){
    stop(enabled?'Ожидание подходящей вкладки':'Выключено');return;
  }
  const value={details:hide?c.host:c.title,state:hide?'Firefox':c.artist||c.host};
  const key=JSON.stringify(value);
  if(port && last===key)return;
  clearTimeout(timer);
  if(port && Date.now()-lastSent<4200){timer=setTimeout(sync,4300-(Date.now()-lastSent));return;}
  if(!port){
    const p=browser.runtime.connectNative('org.firuva.livecontext');
    port=p;
    p.onMessage.addListener(m=>{if(p===port)state=m.status;});
    p.onDisconnect.addListener(()=>{if(p===port)stop(p.error?'Проверь установку моста':'Discord отключён');});
  }
  last=key;lastSent=Date.now();state='Подключение…';port.postMessage(value);
}
browser.runtime.onMessage.addListener((m,s)=>{
  if(m.type==='TAB_STATE'){if(s.tab?.active)sync();return;}
  if(!s.tab && m.type==='preview')return context().then(c=>({c,state}));
  if(!s.tab && m.type==='retry'){stop('Повтор…');return sync();}
});
browser.tabs.onActivated.addListener(sync);
browser.tabs.onUpdated.addListener((id,x,t)=>{if(t.active&&(x.url||x.title||x.status==='complete'))sync();});
browser.windows.onFocusChanged.addListener(sync);
browser.storage.onChanged.addListener(sync);
sync();
