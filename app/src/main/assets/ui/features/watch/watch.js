/* ===== ЧАСЫ (Amazfit / Zepp Hub) =====
   Профиль для локального сервера 127.0.0.1:8766 (провайдеры с ключом, память, флаги) уходит в Kotlin
   при старте и при событиях 'watch:sync' (сохранение провайдеров, иероглифы) и 'memory:changed'.
   Ключи провайдеров в профиль не попадают: они лежат в защищённом хранилище Android.
   Экран «Часы»: Настройки → строка «Часы (Amazfit / Zepp Hub)»: служба, токен, мост Telegram, журнал. */
const Watch=(()=>{
 const native=()=>(typeof KairemaNative!=='undefined'&&KairemaNative.tk)?KairemaNative.tk():'';
 const bridge=()=>(typeof KairemaBridge!=='undefined')?KairemaBridge:null;
 const call=(m,...a)=>{const x=bridge();if(!x||!x[m])throw new Error(L('Работает только в приложении Android'));return x[m](native(),...a)};
 /* Тот же признак, что у tools.js (webKind): OpenRouter, Claude, модели OpenAI с search. */
 const webKindOf=p=>{const u=String(p.url||''),m=String(p.model||'').toLowerCase();if(/openrouter\.ai/.test(u))return'or';if(/anthropic\.com/.test(u))return'anthropic';if(/api\.openai\.com/.test(u)&&/search/.test(m))return'oai';return''};
 function profile(){
  const provs=(S.providers||[]).filter(p=>p.ok&&p.url&&p.model).map(p=>({id:p.id,name:p.name||p.id,url:p.url,model:p.model,web:webKindOf(p)}));
  let memory='';try{memory=typeof memoryPrompt==='function'?String(memoryPrompt()||''):''}catch(e){}
  return{v:1,providers:provs,memory:memory.slice(0,4000),cjk:(st.get('kqcjk')||'1')==='1',active:(typeof actProv==='function'&&actProv())?actProv().id:''};
 }
 let tries=0;
 function sync(){
  const b=bridge();if(!b||!b.setWatchProfile)return;
  const t=native();
  if(!t){if(tries++<20)setTimeout(sync,500);return}
  try{b.setWatchProfile(t,JSON.stringify(profile()))}catch(e){console.log('[watch] профиль: '+e)}
 }
 const fmt=r=>{const d=new Date(r.t);return d.toLocaleString()+' · '+(r.m||'')+' · '+(r.p||'')+'\n? '+(r.q||'')+'\n→ '+(r.e?'Ошибка: '+r.e:(r.a||''))};
 function screen(){
  return page('watch',L('Часы (Amazfit / Zepp Hub)'),b=>{
   b.innerHTML='<p class="sub" style="margin:0 2px 14px"></p>'
    +'<button class="btn" data-svc style="width:100%"></button>'
    +'<p class="sub" style="margin:14px 2px 6px" data-tl></p><pre class="lg-box" data-tok></pre>'
    +'<div class="two"><button class="btn ghost" data-copy></button><button class="btn ghost" data-tg></button></div>'
    +'<button class="btn ghost" data-jr style="width:100%;margin-top:8px"></button><pre class="lg-box" data-jbox></pre>';
   $('.sub',b).textContent=L('Часы ходят на 127.0.0.1:8766. Служба держит сервер живым при выключенном экране. Токен вставьте в настройки Zepp App.');
   const status=()=>{try{return JSON.parse(call('watchStatus')||'{}')}catch(e){return{}}};
   const draw=()=>{
    const s=status();
    $('[data-svc]',b).textContent=L(s.service?'Выключить службу':'Включить постоянную службу');
    $('[data-tl]',b).textContent=L('Сервер')+': '+(s.server||'?')+' · '+L('Токен часов')+(s.profile?'':' · '+L('профиль ещё не получен: откройте провайдеров'));
    $('[data-tok]',b).textContent=s.token||L('Токен появится после запуска сервера');
    $('[data-copy]',b).textContent=L('Скопировать токен');
    $('[data-tg]',b).textContent=L('Мост Telegram (Termux)');
    $('[data-jr]',b).textContent=L('Журнал запросов с часов');
   };
   $('[data-svc]',b).onclick=()=>{try{call('watchService',!status().service);setTimeout(draw,400)}catch(e){toast(String(e.message||e))}};
   $('[data-copy]',b).onclick=()=>{try{const s=status();if(!s.token){toast(L('Токена пока нет'));return}bridge().copyText(s.token);toast(L('Токен скопирован'))}catch(e){toast(String(e.message||e))}};
   $('[data-tg]',b).onclick=()=>{try{toast(call('startTelegramBridge'))}catch(e){toast(String(e.message||e))}};
   $('[data-jr]',b).onclick=()=>{try{const a=JSON.parse(call('watchJournal')||'[]');$('[data-jbox]',b).textContent=a.length?a.slice().reverse().map(fmt).join('\n\n'):L('Запросов с часов пока не было')}catch(e){toast(String(e.message||e))}};
   draw();
  });
 }
 Hooks.on('app:ready',()=>{SCREENS.watch=screen;setTimeout(sync,1000)});
 Hooks.on('watch:sync',()=>sync());
 Hooks.on('memory:changed',()=>sync());
 Hooks.on('settings:rendered',v=>{
  const ab=$('[data-go="about"]',v);if(!ab||$('[data-watch]',v))return;
  const r=el('<button class="sr" data-watch><span class="si c">'+ic('set')+'</span><span class="m"><b></b><small></small></span>'+ic('chevR')+'</button>');
  $('b',r).textContent=L('Часы (Amazfit / Zepp Hub)');$('small',r).textContent=L('Токен, служба и журнал запросов с часов');
  r.onclick=()=>openScreen('watch');ab.insertAdjacentElement('beforebegin',r)});
 return{sync,profile};
})();
