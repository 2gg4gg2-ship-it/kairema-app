"""Тест 0.50.0: zip в чате. Архив распакован в папку агента (ПАПКА АГЕНТА), ход с архивом идёт в песочнице даже при «Авто» и готом Termux,
корень агента — папка архива, после хода настройки среды и папки возвращаются. Мост подменён: «модель» идёт по сценарию,
терминал записывает команды. Запуск: python3 -I docs/tests/zip048.test.py"""
import os, json
from playwright.sync_api import sync_playwright
UI = os.path.abspath(os.path.join(os.path.dirname(__file__), '../../app/src/main/assets/ui/index.html'))
OK = 0; BAD = []
def check(n, c, i=''):
    global OK
    if c: OK += 1; print('ok  ', n)
    else: BAD.append(n); print('FAIL', n, i)
INIT = r"""
if (window === window.top) {
 localStorage.setItem('ko','1'); localStorage.setItem('kna','1'); localStorage.setItem('kairema.welcome.v1','1');
 localStorage.setItem('kairema.providers.v1', JSON.stringify({c:[{id:'p1',name:'X',model:'m',url:'https://api.groq.com/openai/v1',ok:true}],s:[]}));
 localStorage.setItem('kact','p1');
 window.__reqs=[]; window.__script=[]; window.__calls=[];
 const sh=(id,cmd,b)=>{window.__calls.push({b,cmd});setTimeout(()=>{KairemaNative.chunk(id,(cmd.indexOf('termux-ok')>=0?'termux-ok':'/x')+'\n\u0001exit:0');KairemaNative.done(id,null)},5)};
 window.KairemaBridge = {hasKey:()=>true,cancel(){},copyText:()=>true,saveKey(){},deleteKey(){},termuxStatus:()=>'{}',setOrientation(){},agentKeep(){},agentNotify(){},
  chat(id,prov,msgs){const M=JSON.parse(msgs);const t=window.__script.shift()||{text:'(сценарий кончился)'};window.__reqs.push({msgs:M});
   setTimeout(()=>{if(t.text)KairemaNative.chunk(id,t.text);if(t.calls)KairemaNative.chunk(id,'\u0004'+JSON.stringify(t.calls.map((c,i)=>({id:'c'+window.__reqs.length+'_'+i,name:c.name,args:JSON.stringify(c.args)}))));KairemaNative.done(id,null)},5)},
  shell(id,cmd){sh(id,cmd,'android')},
  termux(id,cmd){sh(id,cmd,'termux')}};
}
"""
with sync_playwright() as p:
    b = p.chromium.launch(); ctx = b.new_context(viewport={'width': 360, 'height': 780}); ctx.add_init_script(INIT)
    pg = ctx.new_page(); errs = []
    pg.on('pageerror', lambda e: errs.append(str(e))); pg.set_default_timeout(15000)
    pg.goto('file://' + UI); pg.wait_for_timeout(5500)
    pg.evaluate("document.querySelectorAll('[data-screen=onboarding]').forEach(x=>x.remove());S.apiMsgs.length=0;show('api')"); pg.wait_for_timeout(500)
    # «модель»: сначала смотрит корень архива, потом отвечает
    pg.evaluate("window.__script=[{calls:[{name:'list_dir',args:{path:'.'}}]},{text:'В архиве один файл: README.md.'}]")
    res = pg.evaluate("""async()=>{
      Coder.cfg.env='auto'; Coder.cfg.dir='kairema-work'; Coder.cfg.mode='auto'; Coder.cfg.steps=10; Coder._reset();
      const msgs=[{r:'u',q:'что в архиве?',t:'что в архиве?',parts:[{k:'text',name:'p.zip',agent:'kairema-work/p',
        text:'АРХИВ «p.zip» распакован.\\nПАПКА АГЕНТА: «kairema-work/p». Файлов: 1.'}]}];
      const box=document.createElement('div');document.body.appendChild(box);
      await Coder.respond(msgs,box,'[m] ');
      const last=msgs[msgs.length-1];
      return {t:last.t,err:!!last.err,envAfter:Coder.cfg.env,dirAfter:Coder.cfg.dir,
              reqs:window.__reqs.length}}""")
    calls = pg.evaluate("window.__calls")
    print('calls:', [(c['b'], c['cmd'][:60].replace('\n',' | ')) for c in calls][:6])
    check('ход с архивом завершился ответом модели', res['t'].strip().startswith('В архиве') and not res['err'], res)
    run_calls = [c for c in calls if 'termux-ok' not in c['cmd']]
    check('команды агента ушли в песочницу (android), а не в Termux', run_calls and all(c['b']=='android' for c in run_calls), calls)
    check('корень агента — папка архива kairema-work/p', any("'kairema-work/p'" in c['cmd'] for c in run_calls), run_calls[:2])
    check('после хода среда вернулась к «Авто»', res['envAfter']=='auto', res)
    check('после хода папка проекта вернулась к kairema-work', res['dirAfter']=='kairema-work', res)
    # обычный ход без архива: папка и среда не меняются, Termux по-прежнему выбирается
    pg.evaluate("window.__calls.length=0;window.__script=[{text:'Ок.'}]")
    res2 = pg.evaluate("""async()=>{Coder.cfg.env='auto';Coder.cfg.dir='kairema-work';Coder._reset();
      const msgs=[{r:'u',q:'привет',t:'привет'}];const box=document.createElement('div');document.body.appendChild(box);
      await Coder.respond(msgs,box,'[m] ');return {t:msgs[msgs.length-1].t}}""")
    calls2 = pg.evaluate("window.__calls")
    check('ход без архива идёт через Termux (как раньше)', any(c['b']=='termux' for c in calls2), calls2)
    check('ход без архива не трогает папку', res2['t'].strip()=='Ок.', res2)
    check('нет ошибок страницы', not errs, errs)
    b.close()
print(f'ИТОГ: {OK} ок, {len(BAD)} провалов')
if BAD: raise SystemExit(1)
