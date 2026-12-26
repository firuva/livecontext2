const el=id=>document.getElementById(id);
async function draw(){
  const {c,state}=await browser.runtime.sendMessage({type:'preview'});
  el('host').textContent=c?.host||'Firefox';
  el('title').textContent=c?.title||'Открой обычную вкладку';
  el('artist').textContent=c?.artist||'';
  el('status').textContent=state;
  el('play').hidden=!c?.kind;
  el('play').textContent=c?.paused?'Продолжить':'Пауза';
  el('play').onclick=()=>browser.tabs.sendMessage(c.id,{type:'MEDIA_TOGGLE_PLAY'}).then(draw);
}
browser.storage.local.get({enabled:false,hide:false,mode:'media'}).then(cfg=>{
  for(const key of Object.keys(cfg)){
    const prop=key==='mode'?'value':'checked';
    el(key)[prop]=cfg[key];
    el(key).onchange=()=>browser.storage.local.set({[key]:el(key)[prop]}).then(draw);
  }
});
el('retry').onclick=()=>browser.runtime.sendMessage({type:'retry'}).then(draw);
draw();setInterval(draw,1500);
