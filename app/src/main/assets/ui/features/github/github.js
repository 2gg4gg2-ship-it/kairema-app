/* ===== GITHUB (GitHub) =====
   Подключает репозиторий GitHub как папку агента, только чтение. Токен (личный, fine-grained или classic) хранится в Keystore под id «github-token»:
   в JS он попадает только в момент ввода и сразу очищается; в localStorage его нет и в резервную копию он не входит (после восстановления введите заново).
   Список и скачивание идут через мост: Native.run('ghList') и Native.run('ghClone', [адрес]). Скачанная папка kairema-work/<имя> становится папкой агента
   (песочница): Coder.setDir(). Отправки изменений в GitHub нет. Окно: GitHub.panel() (кнопка в настройках агента).
   Убрать модуль: удалить папку, строку в index.html и кнопку в coder.js (вызов защищён typeof). Тест: docs/tests/github0540.test.py */
const GitHub=(()=>{
 const KEY='github-token';
 const hasTok=()=>{try{return !!Native.sync('hasKey',KEY)}catch(e){return false}};
 const readAll=async(fn,args)=>{let raw='';await Native.run(fn,args,t=>{raw+=t});return raw};
 function panel(){
  const s=sheet('<h2></h2><p class="sub" style="margin:6px 0 10px"></p>'+
   '<label class="cdl" data-l1></label><input class="cdi" data-tok type="password" autocomplete="off" autocapitalize="off" spellcheck="false">'+
   '<div class="sub" data-st style="margin:6px 0 4px"></div>'+
   '<div class="two" style="margin-top:6px"><button class="btn ghost" data-savek></button><button class="btn ghost" data-delk></button></div>'+
   '<label class="cdl" data-l2 style="margin-top:14px"></label><input class="cdi" data-repo autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="owner/repo">'+
   '<button class="btn" data-clone style="width:100%;margin-top:8px"></button>'+
   '<div data-list style="margin-top:12px"></div>'+
   '<button class="btn ghost" data-ok style="width:100%;margin-top:10px"></button>');
  $('h2',s).textContent=L('GitHub: репозитории');
  $('.sub',s).textContent=L('Скачивает репозиторий в папку агента, только чтение. Нужен личный токен GitHub с правом чтения содержимого (Contents: Read) для нужных репозиториев. Токен хранится в Keystore.');
  $('[data-l1]',s).textContent=L('Личный токен GitHub');
  $('[data-l2]',s).textContent=L('Репозиторий: owner/repo или ссылка на github.com');
  const tok=$('[data-tok]',s),st=$('[data-st]',s),repo=$('[data-repo]',s),list=$('[data-list]',s),bc=$('[data-clone]',s);
  $('[data-savek]',s).textContent=L('Сохранить токен');$('[data-delk]',s).textContent=L('Удалить токен');
  $('[data-clone]',s).textContent=L('Скачать в папку агента');$('[data-ok]',s).textContent=L('Готово');
  $('[data-ok]',s).onclick=()=>s.close();
  const status=()=>{st.textContent=hasTok()?L('✓ Токен сохранён. Введите новый, чтобы заменить.'):L('Токен не сохранён.')};
  const showErr=e=>toast(String(e&&e.message||e));
  const loadList=async()=>{
   if(!hasTok()){list.innerHTML='';return}
   list.textContent=L('Загружаю список…');
   try{
    const arr=JSON.parse(await readAll('ghList',[])||'[]');
    list.innerHTML='';
    if(!arr.length){list.textContent=L('Токен не видит ни одного репозитория.');return}
    arr.forEach(r=>{const b=el('<button class="btn ghost" style="width:100%;margin-top:6px;text-align:left"></button>');
     b.textContent=r.full_name+(r.private?' · '+L('приватный'):'')+(r.default_branch?' · '+r.default_branch:'');
     b.onclick=()=>clone(r.full_name);list.append(b)});
   }catch(e){list.textContent='';showErr(e)}
  };
  const clone=async addr=>{
   const v=String(addr||'').trim();if(!v){toast(L('Введите owner/repo или ссылку'));return}
   bc.disabled=true;const old=bc.textContent;bc.textContent=L('Скачиваю…');
   try{
    const r=JSON.parse(await readAll('ghClone',[v])||'{}');
    if(!r.dir)throw new Error(L('Не удалось скачать репозиторий'));
    if(typeof Coder!=='undefined'&&Coder.setDir)Coder.setDir(r.dir);
    toast(L('Скачано файлов: ')+r.files+L('. Папка агента: ')+r.dir+(r.stopped?L(' (часть архива не распакована из-за лимита)'):''));
    s.close();
   }catch(e){showErr(e)}
   finally{bc.disabled=false;bc.textContent=old}
  };
  $('[data-savek]',s).onclick=()=>{const v=tok.value.trim();if(!v){toast(L('Введите токен'));return}
   try{Native.saveKey(KEY,v)}catch(e){showErr(e);return}
   tok.value='';status();loadList()};
  $('[data-delk]',s).onclick=()=>{try{Native.deleteKey(KEY)}catch(e){}status();list.innerHTML=''};
  bc.onclick=()=>clone(repo.value);
  status();loadList();
 }
 return{panel,hasTok}})();
