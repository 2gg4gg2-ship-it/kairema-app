"""Тест 0.55.0: снимок страницы агента. Инструмент screenshot: снимок HTML-файла проекта, картинка в карточке чата (раскрыта),
а модели — следующим сообщением (если модель видит изображения) или описанием. Мост подменён: модель отдаёт сценарий,
shot возвращает готовый JPEG. Проверяются: инструмент есть в запросе и в промпте, путь вне проекта и не-HTML отклоняются
до моста, токен Guard передаётся.
Запуск: python3 -I docs/tests/shot0550.test.py"""
import os, json, subprocess, tempfile
from playwright.sync_api import sync_playwright
UI = os.path.abspath(os.path.join(os.path.dirname(__file__), '../../app/src/main/assets/ui/index.html'))
OK = 0; BAD = []
def check(n, c, i=''):
    global OK
    if c: OK += 1; print('ok  ', n)
    else: BAD.append(n); print('FAIL', n, i)
FAKE = 'AAAA' * 60
WORK = tempfile.mkdtemp(prefix='shot_')
os.makedirs(os.path.join(WORK, 'kairema-work'))
def host_shell(cmd):
    env = dict(os.environ, PYTHONDONTWRITEBYTECODE='1', HOME=WORK)
    r = subprocess.run(['bash', '-c', cmd], cwd=WORK, env=env, capture_output=True, text=True, timeout=60)
    return json.dumps({'out': r.stdout + r.stderr, 'code': r.returncode})
INIT = r"""
if (window === window.top) {
 localStorage.setItem('ko','1'); localStorage.setItem('kna','1'); localStorage.setItem('kairema.welcome.v1','1');
 localStorage.setItem('kairema.providers.v1', JSON.stringify({c:[{id:'p1',name:'X',model:'m',url:'https://api.groq.com/openai/v1',ok:true}],s:[]}));
 localStorage.setItem('kact','p1');
 window.__reqs=[]; window.__script=[]; window.__shots=[];
 window.KairemaBridge = {hasKey:()=>true,cancel(){},copyText:()=>true,saveKey(){},deleteKey(){},termuxStatus:()=>'{}',setOrientation(){},agentKeep(){},agentNotify(){},
  chat(t,id,prov,msgs){if(t!=='T0K'){KairemaNative.done(id,'отказано: запрос не из приложения');return}const P=JSON.parse(prov),M=JSON.parse(msgs);
   const sc=window.__script.shift()||{parts:['(конец сценария)']};window.__reqs.push({prov:P,msgs:M});
   setTimeout(()=>{ if(sc.calls){KairemaNative.chunk(id,'\u0004'+JSON.stringify(sc.calls.map((c,i)=>({id:'c'+window.__reqs.length+'_'+i,name:c.name,args:JSON.stringify(c.args)}))))}
     (sc.parts||[]).forEach(c=>{if(c)KairemaNative.chunk(id,c)}); KairemaNative.done(id,null)},10)},
  shot(t,id,dir,path,w,h,wait){ if(t!=='T0K'){KairemaNative.done(id,'отказано: запрос не из приложения');return}
   window.__shots.push([dir,path,w,h,wait]);
   setTimeout(()=>{KairemaNative.chunk(id,'A'.repeat(240));KairemaNative.done(id,null)},10)},
  shell(t,id,cmd,to){window.hostShell(cmd).then(j=>{const r=JSON.parse(j);KairemaNative.chunk(id,r.out+'\n\u0001exit:'+r.code);KairemaNative.done(id,null)})}};
}"""
with sync_playwright() as p:
    b = p.chromium.launch(); ctx = b.new_context(viewport={'width': 360, 'height': 780}); ctx.add_init_script(INIT)
    pg = ctx.new_page(); errs = []
    pg.on('pageerror', lambda e: errs.append(str(e))); pg.set_default_timeout(15000)
    pg.expose_function('hostShell', host_shell)
    pg.goto('file://' + UI); pg.wait_for_timeout(5500)
    pg.evaluate("document.querySelectorAll('[data-screen=onboarding]').forEach(x=>x.remove());S.apiMsgs.length=0;show('api')"); pg.wait_for_timeout(700)
    pg.evaluate("KairemaNative.tok('T0K')")

    def run(script, q):
        pg.evaluate("window.__script=%s;window.__reqs=[];window.__shots=[];window.__done=false" % json.dumps(script))
        pg.evaluate("(()=>{Coder.cfg.on=1;Coder.cfg.mode='auto';Coder.cfg.env='sandbox';Coder.cfg.dir='kairema-work';Coder.cfg.steps=40;Coder.cfg.instr=1;Coder._reset();S.apiMsgs.length=0;S.apiMsgs.push({r:'u',q:%s,t:%s});const box=document.querySelector('#v-api .msgs');window.__p=respond(S.apiMsgs,box,'').then(()=>{window.__done=true})})();0" % (json.dumps(q), json.dumps(q)))
        pg.wait_for_function('window.__done===true', timeout=60000)
        return pg.evaluate("(()=>{const m=S.apiMsgs[S.apiMsgs.length-1];return{t:m.t,ag:(m.ag||[]).map(s=>({n:s.n,st:s.st,o:s.o||'',img:s.img?s.img.slice(0,30):''}))}})()")

    # 1. снимок страницы: карточка с картинкой, шот получил папку, файл и размеры
    r1 = run([{'calls': [{'name': 'screenshot', 'args': {'path': 'index.html'}}]}, {'parts': ['Готово: страница проверена.']}], 'Покажи игру')
    shot_card = [a for a in r1['ag'] if a['n'] == 'screenshot']
    check('снимок: карточка инструмента есть и успешна', len(shot_card) == 1 and shot_card[0]['st'] == 'ok', r1)
    check('снимок: картинка в карточке (JPEG)', bool(shot_card) and shot_card[0]['img'] == ('data:image/jpeg;base64,' + 'A' * 240)[:30], shot_card)
    check('снимок: карточка с картинкой раскрыта и показана', pg.evaluate("!!document.querySelector('#v-api .msg.a details.cds[open] img.shotimg')"))
    sh = pg.evaluate("window.__shots")
    check('снимок: шот получил папку, файл, размеры 360×640 и ожидание 800', sh == [['kairema-work', 'index.html', 360, 640, 800]], sh)
    reqs = pg.evaluate("window.__reqs")
    check('снимок: инструмент screenshot передан модели и есть в системной подсказке', 'screenshot' in json.dumps(reqs[0]['prov'].get('tools', [])) and 'screenshot' in reqs[0]['prov']['system'])
    route = pg.evaluate("Vision.route(actProv())")
    if route == 'native':
        check('снимок: модель с распознаванием получает картинку следующим сообщением', 'image_url' in json.dumps(reqs[1]['msgs'], ensure_ascii=False))
    else:
        check('снимок: модель без распознавания получает описание или отказ текстом', ('не видит' in json.dumps(reqs[1]['msgs'], ensure_ascii=False)) or ('Описание' in json.dumps(reqs[1]['msgs'], ensure_ascii=False)) or ('описание' in json.dumps(reqs[1]['msgs'], ensure_ascii=False)), route)

    # 2. путь вне проекта — ошибка до моста
    r2 = run([{'calls': [{'name': 'screenshot', 'args': {'path': '../secret.html'}}]}, {'parts': ['ок']}], 'Сними')
    c2 = [a for a in r2['ag'] if a['n'] == 'screenshot']
    check('путь вне проекта: ошибка в карточке, мост не вызван', c2 and c2[0]['st'] == 'err' and pg.evaluate("window.__shots.length") == 0, (c2, pg.evaluate("window.__shots")))
    msgs2 = json.dumps(pg.evaluate("window.__reqs")[1]['msgs'], ensure_ascii=False)
    check('путь вне проекта: модель получает причину', 'путь вне папки проекта' in msgs2, (c2, msgs2[-600:]))

    # 3. файл не HTML — ошибка до моста
    r3 = run([{'calls': [{'name': 'screenshot', 'args': {'path': 'a.txt'}}]}, {'parts': ['ок']}], 'Сними текст')
    c3 = [a for a in r3['ag'] if a['n'] == 'screenshot']
    check('не HTML: ошибка, мост не вызван', c3 and c3[0]['st'] == 'err' and pg.evaluate("window.__shots.length") == 0)
    check('не HTML: модель получает понятную причину', 'HTML' in json.dumps(pg.evaluate("window.__reqs")[1]['msgs'], ensure_ascii=False))

    check('страница без ошибок', not errs, errs)
    b.close()
print('ИТОГ: %d ок, %d провалов' % (OK, len(BAD)))
if BAD: print('провалы:', BAD); raise SystemExit(1)
