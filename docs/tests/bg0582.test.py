"""Тест 0.58.2: ход не пропадает, если приложение закрыли во время ответа.
1) Промежуточное сохранение: пока ход идёт, он пишется в хранилище (не чаще раза в 3 с, без синхронизации с облаком);
2) После перезапуска прерванный ход открывается с частичным текстом и пометкой «Ответ прерван… Напишите «продолжай»»;
3) «Полный авто» не останавливает агента по лимиту шагов (cfg.steps=1 не обрывает три шага).
Запуск: python3 -I docs/tests/bg0582.test.py"""
import os, json, tempfile, subprocess
from playwright.sync_api import sync_playwright
UI = os.path.abspath(os.path.join(os.path.dirname(__file__), '../../app/src/main/assets/ui/index.html'))
OK = 0; BAD = []
def check(n, c, i=''):
    global OK
    if c: OK += 1; print('ok  ', n)
    else: BAD.append(n); print('FAIL', n, i)
WORK = tempfile.mkdtemp(prefix='bg82_')
INIT = r"""
if (window === window.top) {
 localStorage.setItem('ko','1'); localStorage.setItem('kna','1'); localStorage.setItem('kairema.welcome.v1','1');
 localStorage.setItem('kairema.providers.v1', JSON.stringify({c:[{id:'p1',name:'X',model:'m',url:'https://api.groq.com/openai/v1',ok:true}],s:[]}));
 localStorage.setItem('kact','p1');
 window.__script=[]; window.__reqs=[];
 window.KairemaBridge = {hasKey:()=>true,cancel(){},copyText:()=>true,saveKey(){},deleteKey(){},termuxStatus:()=>'{}',setOrientation(){},agentKeep(){},agentNotify(){},
  chat(t,id,prov,msgs){ if(t!=='T0K'){KairemaNative.done(id,'отказано');return}
   const sc=window.__script.shift()||{parts:['(конец)']};window.__reqs.push(JSON.parse(msgs));
   setTimeout(()=>{ if(sc.calls)KairemaNative.chunk(id,'\u0004'+JSON.stringify(sc.calls.map((c,i)=>({id:'c'+window.__reqs.length+'_'+i,name:c.name,args:JSON.stringify(c.args)}))));
     (sc.parts||[]).forEach(c=>{if(c)KairemaNative.chunk(id,c)}); KairemaNative.done(id,null)},10)},
  shell(t,id,cmd){setTimeout(()=>{KairemaNative.chunk(id,'ok-'+(cmd.length)+'\n\u0001exit:0');KairemaNative.done(id,null)},5)}};
}"""
def start(pg_ctx, ready_ms=4500):
    pg = pg_ctx.new_page(); errs = []
    pg.on('pageerror', lambda e: errs.append(str(e))); pg.set_default_timeout(15000)
    pg.goto('file://' + UI); pg.wait_for_timeout(ready_ms)
    return pg, errs
with sync_playwright() as p:
    b = p.chromium.launch(); ctx = b.new_context(viewport={'width': 360, 'height': 780}); ctx.add_init_script(INIT)
    pg, errs = start(ctx)

    # 1. Промежуточное сохранение: ход в работе пишется в хранилище без окончания хода
    pg.evaluate("""(()=>{const c={id:'live1',title:'Тест',named:1,pinned:0,ts:Date.now(),msgs:[{r:'u',q:'вопрос',t:'вопрос'},{r:'a',t:'',ag:[]}]};
      Chx.list.push(c);Chx.cur=c;Chx.persist();window.__c=c;})()""")
    pg.evaluate("""(()=>{const m=window.__c.msgs[1];m.live=1;m.ag.push({k:'say',t:'Смотрю файлы.'});m.ag.push({k:'tool',n:'run_command',h:'run_command ls',st:'ok',d:'$ ls',o:'a.txt'});
      Hooks.run('chat:progress',m);m.t='Частичный ответ';Hooks.run('chat:progress',m)})()""")
    before = pg.evaluate("(localStorage.getItem('kairema.chats.v1')||'').includes('Частичный ответ')")
    check('сразу после шага ход ещё не записан (троттлинг 3 с)', not before)
    pg.wait_for_timeout(3300)
    stored = pg.evaluate("localStorage.getItem('kairema.chats.v1')||''")
    check('через 3 с ход в работе записан с текстом и флагом live', 'Частичный ответ' in stored and '"live":1' in stored)
    check('в записи есть шаг инструмента', 'run_command ls' in stored)

    # 2. Перезапуск: прерванный ход открывается с текстом и пометкой остановки
    pg, errs2 = start(ctx)
    st = pg.evaluate("""(()=>{const c=Chx.list.find(x=>x.id==='live1');if(!c)return null;const m=c.msgs[1];
      return {text:m.t,stopped:!!m.stopped,live:!!m.live,last:(m.ag||[]).slice(-1)[0],n:m.ag.length}})()""")
    check('после перезапуска ход найден', st is not None, st)
    check('частичный текст сохранён', st and st['text'] == 'Частичный ответ', st)
    check('ход помечен как остановленный, не «в работе»', st and st['stopped'] and not st['live'], st)
    check('в конце хода карточка «Ответ прерван… продолжай»', st and st['last'] and st['last'].get('n') == 'checkpoint' and 'Ответ прерван' in st['last'].get('h', ''), st and st['last'])
    check('ошибок страницы нет', not errs2, errs2)

    # 3. Окончание хода сохраняет окончательную версию и снимает флаг live
    pg.evaluate("""(()=>{const c=Chx.list.find(x=>x.id==='live1');const m={r:'a',t:'Готово',live:1,ag:[]};c.msgs.push(m);
      Hooks.run('chat:progress',m);m.live=0;Hooks.run('chat:live-done',m);window.__m=m})()""")
    pg.wait_for_timeout(200)
    stored2 = pg.evaluate("localStorage.getItem('kairema.chats.v1')||''")
    check('после окончания хода запись без флага live', 'Готово' in stored2 and '"live":1' not in stored2)

    # 4. «Полный авто»: лимит шагов 1 не обрывает три шага
    pg.evaluate("KairemaNative.tok('T0K')")
    pg.evaluate("window.__script=%s;window.__reqs=[]" % json.dumps([
        {'calls': [{'name': 'run_command', 'args': {'command': 'echo 1'}}]},
        {'calls': [{'name': 'run_command', 'args': {'command': 'echo 2'}}]},
        {'calls': [{'name': 'run_command', 'args': {'command': 'echo 3'}}]},
        {'parts': ['Все три команды выполнены.']}]))
    pg.evaluate("""(()=>{Coder.cfg.on=1;Coder.cfg.mode='auto';Coder.cfg.env='sandbox';Coder.cfg.dir='kairema-work';Coder.cfg.steps=1;Coder.cfg.instr=1;
      Coder._reset();const ch=Chx.open(Chx.fresh());S.apiMsgs.length=0;S.apiMsgs.push({r:'u',q:'Сделай три шага',t:'Сделай три шага'});
      const box=document.querySelector('#v-api .msgs');window.__done=false;
      respond(S.apiMsgs,box).finally(()=>{window.__done=true})})()""")
    pg.wait_for_function("window.__done===true", timeout=60000)
    steps = pg.evaluate("(()=>{const a=(S.apiMsgs[S.apiMsgs.length-1]||{}).ag;return a?a.length:-1})()")
    txt = pg.evaluate("(S.apiMsgs.slice(-1)[0]||{}).t||''")
    tools = pg.evaluate("(document.querySelectorAll('#v-api .cdc .cds').length)")
    check('три шага выполнены при лимите 1 (в режиме «Полный авто»)', tools >= 3, tools)
    check('итог агента — текст последнего ответа', txt == 'Все три команды выполнены.', txt)
    check('ошибок страницы нет', not errs, errs)
    print('ИТОГ: %d ок, %d провалов' % (OK, len(BAD)), BAD)
    b.close()
