/* ===== Шторка слева (0.67.0) =====
   Открывается кнопкой «меню» в шапке чата или свайпом от левого края. Внутри: «Новый чат», поиск,
   список чатов (закреплённые сверху, текущий выделен), меню чата (закрепить, переименовать, удалить)
   и переходы в «Терминал» и «Настройки». Список чатов берётся из того же Chx, что и экран «Чаты».
   Кнопка «Назад» Android закрывает шторку: элемент с классом spg и методом close. */
const Drw=(()=>{
 const api={};
 let box=null;
 /* Иконки, которых нет в общем наборе P (base.js) */
 if(typeof P!=='undefined'){
  if(!P.menu)P.menu='<path d="M4 7h16M4 12h16M4 17h16"/>';
  if(!P.term)P.term='<path d="M5 8l4 4-4 4M12 17h7"/>';
 }
 const I=n=>`<svg class="i" viewBox="0 0 24 24">${P[n]||''}</svg>`;
 const isOpen=()=>!!(box&&box.classList.contains('on'));
 const close=()=>{
  if(!box)return;const b=box;box=null;b.classList.remove('on');
  setTimeout(()=>b.remove(),300)};
 const row=(cls,icon,title,sub)=>{
  const r=document.createElement('button');r.type='button';r.className='drw-r '+(cls||'');
  r.innerHTML=`${icon}<span class="m"><b></b>${sub?'<small></small>':''}</span>`;
  $('b',r).textContent=title;if(sub)$('small',r).textContent=sub;
  return r};
 const chatSub=c=>Chx.when(c.ts)+' · '+(c.msgs.filter(m=>m.t).length||'0')+(LANG==='en'?' msgs':' сообщ.');
 /* Список чатов перерисовывается после каждого действия */
 const list=()=>{
  if(!box)return;const l=$('.drw-l',box);l.innerHTML='';
  Chx.load();
  const ls=Chx.sorted();
  const sec=t=>{const h=document.createElement('p');h.className='drw-sec';h.textContent=t;l.append(h)};
  if(!ls.length){const e=document.createElement('p');e.className='drw-sec';e.textContent=LANG==='en'?'No saved chats yet':'Сохранённых чатов пока нет';l.append(e);return}
  const anyPin=ls.some(c=>c.pinned);
  if(anyPin)sec(LANG==='en'?'Pinned':'Закреплённые');
  let shownOther=false;
  ls.forEach(c=>{
   if(anyPin&&!c.pinned&&!shownOther){sec(LANG==='en'?'Other':'Остальные');shownOther=true}
   const r=row((Chx.cur&&Chx.cur.id===c.id)?'cur':'',c.pinned?I('pin'):'',c.title||(LANG==='en'?'Untitled':'Без названия'),chatSub(c));
   if(!c.title)$('b',r).classList.add('chx-un');
   r.onclick=()=>{
    if(Chx.busy){toast(LANG==='en'?'Wait for the answer':'Дождитесь ответа');return}
    close();Chx.open(c);apiView()};
   const dots=document.createElement('span');dots.className='drw-dots';dots.setAttribute('role','button');dots.setAttribute('aria-label',LANG==='en'?'Chat menu':'Меню чата');dots.innerHTML=I('dots');
   dots.onclick=e=>{e.stopPropagation();menu([
    {i:'pin',l:c.pinned?'Открепить':'Закрепить',f:()=>Chx.pin(c,list)},
    {i:'edit',l:'Переименовать',f:()=>Chx.rename(c,list)},
    {i:'trash',l:'Удалить',d:1,f:()=>Chx.remove(c,list)}])};
   r.append(dots);l.append(r)})};
 const go=(fn)=>{close();setTimeout(fn,310)};
 const build=()=>{
  const s=document.createElement('div');s.className='spg drw';s.dataset.screen='drawer';
  s.innerHTML=`<div class="drw-sc"></div><aside class="drw-p" role="dialog" aria-modal="true" aria-label="Меню">
   <div class="drw-h"><span class="drw-brand">Kairema</span></div>
   <div class="drw-a"></div><div class="drw-l"></div>
   <nav class="drw-f"></nav></aside>`;
  s.close=close;
  const a=$('.drw-a',s);
  const nc=row('','',LANG==='en'?'New chat':'Новый чат','');nc.querySelector('.m').insertAdjacentHTML('beforebegin',I('plus'));nc.querySelector('b').textContent=LANG==='en'?'New chat':'Новый чат';
  nc.querySelector('small')&&nc.querySelector('small').remove();
  nc.onclick=()=>go(()=>Chx.create(apiView));
  a.append(nc);
  if(typeof Srch!=='undefined'){const sr=row('',I('search'),LANG==='en'?'Search':'Поиск','');sr.onclick=()=>go(()=>Srch.open());a.append(sr)}
  const all=row('',I('chat'),LANG==='en'?'All chats':'Все чаты','');all.onclick=()=>go(()=>chatsPage());a.append(all);
  const f=$('.drw-f',s);
  const t=row('',I('term'),LANG==='en'?'Terminal':'Терминал','');t.onclick=()=>go(()=>show('term'));
  const g=row('',I('set'),LANG==='en'?'Settings':'Настройки','');g.onclick=()=>go(()=>show('set'));
  f.append(t,g);
  s.addEventListener('click',e=>{if(e.target.classList.contains('drw-sc'))close()});
  return s};
 api.open=()=>{
  if(isOpen())return;
  Chx.load();
  box=build();(typeof app!=='undefined'?app:document.body).append(box);
  list();
  requestAnimationFrame(()=>requestAnimationFrame(()=>{if(box)box.classList.add('on')}))};
 api.close=close;
 api.isOpen=isOpen;
 /* Кнопка в шапке чата (делегирование: шапка перерисовывается) */
 document.addEventListener('click',e=>{const b=e.target.closest&&e.target.closest('[data-drw]');if(b){e.preventDefault();api.open()}},false);
 /* Свайп от левого края: палец начинается у края и уходит вправо */
 let sx=0,sy=0,on=0;
 document.addEventListener('touchstart',e=>{const t=e.touches[0];on=!isOpen()&&t.clientX<22;sx=t.clientX;sy=t.clientY},{passive:true});
 document.addEventListener('touchmove',e=>{
  if(!on)return;const t=e.touches[0];
  if(t.clientX-sx>64&&Math.abs(t.clientY-sy)<40){on=0;api.open()}},{passive:true});
 document.addEventListener('touchend',()=>{on=0},{passive:true});
 return api})();
