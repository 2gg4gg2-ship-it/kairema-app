/* ===== Шторка слева (0.68.0) =====
   Открывается кнопкой меню в шапке чата или свайпом от левого края.
   Сверху: «Новый чат», «Поиск», «Проекты», «Все чаты». Ниже список чатов (закреплённые сверху, текущий выделен),
   либо список проектов, либо чаты одного проекта. У чата меню: Закрепить, Переименовать, Клонировать,
   Поделиться, Перейти в проект, Удалить. Внизу: «Тема» и «Настройки».
   Проекты хранятся на этом телефоне (kairema.projects.v1): проект — имя и список id чатов. Синхронизации с облаком пока нет.
   Кнопка «Назад» Android закрывает шторку: элемент с классом spg и методом close. */
const Prj=(()=>{
 const K='kairema.projects.v1';
 const get=()=>{try{const o=JSON.parse(localStorage.getItem(K)||'null');return Array.isArray(o)?o:[]}catch(e){return []}};
 const put=a=>{try{localStorage.setItem(K,JSON.stringify(a))}catch(e){}};
 const api={};
 api.list=()=>get();
 api.create=name=>{const a=get();const p={id:'p'+Date.now().toString(36)+Math.random().toString(36).slice(2,6),name:String(name).trim().slice(0,60)||'Проект',chats:[]};a.push(p);put(a);return p};
 api.rename=(p,name)=>{const a=get();const q=a.find(x=>x.id===p.id);if(q){q.name=String(name).trim().slice(0,60)||q.name;put(a)}};
 api.remove=p=>put(get().filter(x=>x.id!==p.id));
 api.assign=(cid,pid)=>{const a=get();a.forEach(p=>{p.chats=(p.chats||[]).filter(x=>x!==cid)});if(pid){const p=a.find(x=>x.id===pid);if(p)p.chats.push(cid)}put(a)};
 api.of=cid=>get().find(p=>(p.chats||[]).includes(cid))||null;
 api.chats=pid=>{const p=get().find(x=>x.id===pid);return p?(p.chats||[]):[]};
 return api})();
const Drw=(()=>{
 const api={};
 let box=null,view='chats',pid=null;
 /* Иконки шторки: часть из общего набора P (base.js), остальные — здесь (P может быть закрыт для записи) */
 const ICO={menu:'<path d="M4 7h16M4 12h16M4 17h16"/>',term:'<path d="M5 8l4 4-4 4M12 17h7"/>',folder:'<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',x:'<path d="M6 6l12 12M18 6L6 18"/>'};
 /* base.js читается после этого файла, поэтому значок закрепа добавляем при открытии шторки (как в chats.js) */
 const ensureIcons=()=>{if(typeof P!=='undefined'&&!P.pin)P.pin='<path d="M12 17v5M8.5 3h7l-1.2 6.2L18 13v2H6v-2l3.7-3.8z"/>'};
 const I=n=>`<svg class="i" viewBox="0 0 24 24">${(typeof P!=='undefined'&&P[n])||ICO[n]||''}</svg>`;
 const L2=(ru,en)=>(typeof LANG!=='undefined'&&LANG==='en')?en:ru;
 const isOpen=()=>!!(box&&box.classList.contains('on'));
 const close=()=>{
  if(!box)return;const b=box;box=null;b.classList.remove('on');
  setTimeout(()=>b.remove(),300)};
 const row=(cls,icon,title,sub)=>{
  const r=document.createElement('button');r.type='button';r.className='drw-r '+(cls||'');
  r.innerHTML=`${icon}<span class="m"><b></b>${sub?'<small></small>':''}</span>`;
  $('b',r).textContent=title;if(sub)$('small',r).textContent=sub;
  return r};
 const dotsOf=(r,items)=>{
  const d=document.createElement('span');d.className='drw-dots';d.setAttribute('role','button');d.setAttribute('aria-label',L2('Меню','Menu'));d.innerHTML=I('dots');
  d.onclick=e=>{e.stopPropagation();ensureIcons();menu(items())};
  r.append(d)};
 const chatSub=c=>Chx.when(c.ts)+' · '+(c.msgs.filter(m=>m.t).length||'0')+L2(' сообщ.',' msgs');
 const busyToast=()=>toast(L2('Дождитесь ответа','Wait for the answer'));
 const openChat=c=>{if(Chx.busy){busyToast();return}close();Chx.open(c);apiView()};
 const sec=(l,t)=>{const h=document.createElement('p');h.className='drw-sec';h.textContent=t;l.append(h)};
 const chatRow=(l,c)=>{
  const r=row((Chx.cur&&Chx.cur.id===c.id)?'cur':'',c.pinned?I('pin'):'',c.title||L2('Без названия','Untitled'),chatSub(c));
  if(!c.title)$('b',r).classList.add('chx-un');
  r.onclick=()=>openChat(c);
  dotsOf(r,()=>api.chatItems(c,render));
  l.append(r)};
 /* Пункты меню чата. Используются и в шторке, и на экране «Чаты». done — перерисовать список. */
 api.chatItems=(c,done)=>[
  {i:'pin',l:c.pinned?'Открепить':'Закрепить',f:()=>Chx.pin(c,done)},
  {i:'edit',l:'Переименовать',f:()=>Chx.rename(c,done)},
  {i:'cpy',l:'Клонировать',f:()=>{Chx.clone(c);toast(L2('Чат скопирован','Chat copied'));done()}},
  {i:'shr',l:'Поделиться',f:()=>{if(Chx.busy){busyToast();return}Chx.open(c);apiView();setTimeout(()=>{if(typeof Sx!=='undefined')Sx.chatSheet()},260)}},
  {i:'chat',l:'Перейти в проект',f:()=>projPick(c,done)},
  {i:'trash',l:'Удалить',d:1,f:()=>Chx.remove(c,done)}];
 const projNew=cb=>{
  const s=sheet(`<h2 style="margin-bottom:10px">${L2('Новый проект','New project')}</h2><input id="pjn" maxlength="60" placeholder="${L2('Название проекта','Project name')}" style="width:100%;box-sizing:border-box;min-height:48px;padding:0 14px;border-radius:var(--r-md);border:1px solid var(--line);background:var(--s1);color:var(--tx);font:inherit"><button class="btn" data-pjc style="width:100%;min-height:48px;margin-top:12px">${L2('Создать','Create')}</button>`);
  const inp=$('#pjn',s);setTimeout(()=>inp&&inp.focus(),200);
  const go=()=>{const v=inp.value.trim();if(!v){inp.focus();return}const p=Prj.create(v);s.close();cb&&cb(p)};
  $('[data-pjc]',s).onclick=go;inp.onkeydown=e=>{if(e.key==='Enter')go()}};
 const projPick=(c,done)=>{
  const items=Prj.list().map(p=>({i:'chat',l:p.name,f:()=>{Prj.assign(c.id,p.id);done()}}));
  items.push({i:'plus',l:L2('Новый проект','New project'),f:()=>projNew(p=>{Prj.assign(c.id,p.id);done()})});
  if(Prj.of(c.id))items.push({i:'x',l:L2('Убрать из проекта','Remove from project'),f:()=>{Prj.assign(c.id,null);done()}});
  menu(items)};
 const projMenu=p=>[
  {i:'edit',l:'Переименовать',f:()=>{const s=sheet(`<h2 style="margin-bottom:10px">${L2('Переименовать проект','Rename project')}</h2><input id="pjr" maxlength="60" value="" style="width:100%;box-sizing:border-box;min-height:48px;padding:0 14px;border-radius:var(--r-md);border:1px solid var(--line);background:var(--s1);color:var(--tx);font:inherit"><button class="btn" data-pjc style="width:100%;min-height:48px;margin-top:12px">${L2('Сохранить','Save')}</button>`);const inp=$('#pjr',s);inp.value=p.name;$('[data-pjc]',s).onclick=()=>{Prj.rename(p,inp.value);s.close();render()}}},
  {i:'trash',l:L2('Удалить проект','Delete project'),d:1,f:()=>{Prj.remove(p);render()}}];
 /* Тело шторки: три вида — чаты, проекты, чаты проекта */
 const render=()=>{
  if(!box)return;const l=$('.drw-l',box);l.innerHTML='';
  Chx.load();
  if(view==='projects'){
   const nb=row('','',L2('Новый проект','New project'),'');nb.insertAdjacentHTML('afterbegin',I('plus'));nb.onclick=()=>projNew(()=>render());l.append(nb);
   const ps=Prj.list();
   if(!ps.length)sec(l,L2('Проектов пока нет','No projects yet'));
   ps.forEach(p=>{
    const r=row('',I('folder'),p.name,(p.chats||[]).length+L2(' чатов',' chats'));
    r.onclick=()=>{view='proj';pid=p.id;render()};
    dotsOf(r,()=>projMenu(p));l.append(r)});
   return}
  if(view==='proj'){
   const p=Prj.list().find(x=>x.id===pid);
   if(!p){view='projects';render();return}
   const back=row('',I('back'),L2('Все проекты','All projects'),'');back.onclick=()=>{view='projects';render()};l.append(back);
   sec(l,p.name);
   const cs=Chx.list.filter(c=>(p.chats||[]).includes(c.id)).sort((a,b)=>b.ts-a.ts);
   if(!cs.length)sec(l,L2('В проекте пока нет чатов. Откройте меню чата и выберите «Перейти в проект».','No chats in this project yet. Open a chat menu and choose “Move to project”.'));
   cs.forEach(c=>chatRow(l,c));
   return}
  /* чаты */
  const ls=Chx.sorted();
  if(!ls.length){sec(l,L2('Сохранённых чатов пока нет','No saved chats yet'));return}
  const anyPin=ls.some(c=>c.pinned);
  if(anyPin)sec(l,L2('Закреплённые','Pinned'));
  let other=false;
  ls.forEach(c=>{
   if(anyPin&&!c.pinned&&!other){sec(l,L2('Остальные','Other'));other=true}
   chatRow(l,c)})};
 const themeName=()=>{const TN=['Тёмная','Светлая','Авто'],TK=['dark','light','auto'];const i=TK.indexOf(typeof S!=='undefined'?S.theme:'');return i>=0?TN[i]:''};
 const foot=()=>{const f=box&&$('.drw-f',box);if(!f)return;const t=$('[data-tm] small',f);if(t)t.textContent=themeName()};
 api.refresh=()=>{if(box)render()};
 api.foot=foot;
 const go=fn=>{close();setTimeout(fn,310)};
 const build=()=>{
  const s=document.createElement('div');s.className='spg drw';s.dataset.screen='drawer';
  s.innerHTML=`<div class="drw-sc"></div><aside class="drw-p" role="dialog" aria-modal="true" aria-label="${L2('Меню','Menu')}">
   <div class="drw-h"><span class="drw-brand">Kairema</span></div>
   <div class="drw-a"></div><div class="drw-l"></div>
   <nav class="drw-f"></nav></aside>`;
  s.close=close;
  const a=$('.drw-a',s);
  const nc=row('',I('plus'),L2('Новый чат','New chat'),'');nc.onclick=()=>go(()=>Chx.create(apiView));a.append(nc);
  if(typeof Srch!=='undefined'){const sr=row('',I('search'),L2('Поиск','Search'),'');sr.onclick=()=>go(()=>Srch.open());a.append(sr)}
  const pr=row('',I('folder'),L2('Проекты','Projects'),'');pr.onclick=()=>{view=view==='projects'?'chats':'projects';render()};pr.dataset.prj='1';a.append(pr);
  const all=row('',I('chat'),L2('Все чаты','All chats'),'');all.onclick=()=>go(()=>chatsPage());a.append(all);
  const f=$('.drw-f',s);
  const th=row('',I('star'),L2('Закладки','Bookmarks'),'');th.dataset.marks='1';
  th.onclick=()=>go(()=>{if(typeof Org!=='undefined')Org.screen()});
  const g=row('',I('set'),L2('Настройки','Settings'),'');g.onclick=()=>go(()=>show('set'));
  f.append(th,g);
  s.addEventListener('click',e=>{if(e.target.classList.contains('drw-sc'))close()});
  return s};
 api.open=()=>{
  if(isOpen())return;
  Chx.load();ensureIcons();view='chats';pid=null;
  box=build();(typeof app!=='undefined'?app:document.body).append(box);
  render();foot();
  requestAnimationFrame(()=>requestAnimationFrame(()=>{if(box)box.classList.add('on')}))};
 api.close=close;
 api.isOpen=isOpen;
 /* Кнопка меню в шапке чата (делегирование: шапка перерисовывается) */
 document.addEventListener('click',e=>{const b=e.target.closest&&e.target.closest('[data-drw]');if(b){e.preventDefault();api.open()}},false);
 /* Кнопка «+» в шапке чата: новый чат (0.69.0) */
 document.addEventListener('click',e=>{const b=e.target.closest&&e.target.closest('[data-chn]');if(b){e.preventDefault();Chx.create(apiView)}},false);
 /* Свайп от левого края: палец начинается у края и уходит вправо */
 let sx=0,sy=0,on=0;
 document.addEventListener('touchstart',e=>{const t=e.touches[0];on=!isOpen()&&t.clientX<22;sx=t.clientX;sy=t.clientY},{passive:true});
 document.addEventListener('touchmove',e=>{
  if(!on)return;const t=e.touches[0];
  if(t.clientX-sx>64&&Math.abs(t.clientY-sy)<40){on=0;api.open()}},{passive:true});
 document.addEventListener('touchend',()=>{on=0},{passive:true});
 return api})();
