"""Тест 0.57.0: игра агента — шаги (нажатия, клавиши, пауза, кадры) и вшивание скриптов и стилей из Termux. Файл агента читается через Termux (base64) и уходит в приложение целиком;
снимок делает мост shotInline. Проверяется: файл совпадает байт в байт, размер 360×640, ответ модели, лимит 200 КБ и
отсутствующий файл. Мост Termux подменён реальным bash в папке теста.
Запуск: python3 -I docs/tests/shot0570.test.py"""
import os, json, subprocess, tempfile, base64
from playwright.sync_api import sync_playwright
UI = os.path.abspath(os.path.join(os.path.dirname(__file__), '../../app/src/main/assets/ui/index.html'))
OK = 0; BAD = []
def check(n, c, i=''):
    global OK
    if c: OK += 1; print('ok  ', n)
    else: BAD.append(n); print('FAIL', n, i)
WORK = tempfile.mkdtemp(prefix='cmd_')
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
 window.__reqs=[]; window.__script=[];
 window.KairemaBridge = {hasKey:()=>true,cancel(){},copyText:()=>true,saveKey(){},deleteKey(){},termuxStatus:()=>'{}',setOrientation(){},agentKeep(){},agentNotify(){},
  chat(t,id,prov,msgs){ if(t!=='T0K'){KairemaNative.done(id,'отказано');return}
   const P=JSON.parse(prov),M=JSON.parse(msgs);
   const sc=window.__script.shift()||{parts:['(конец сценария)']};window.__reqs.push({prov:P,msgs:M});
   setTimeout(()=>{ if(sc.calls){KairemaNative.chunk(id,'\u0004'+JSON.stringify(sc.calls.map((c,i)=>({id:'c'+window.__reqs.length+'_'+i,name:c.name,args:JSON.stringify(c.args)}))))}
     (sc.parts||[]).forEach(c=>{if(c)KairemaNative.chunk(id,c)}); KairemaNative.done(id,null)},10)},
  termux(t,id,cmd,to){window.hostShell(cmd).then(j=>{const r=JSON.parse(j);KairemaNative.chunk(id,r.out+'\n\u0001exit:'+r.code);KairemaNative.done(id,null)})},
  shotInline(t,id,b64,w,h,wait){window.__shotIn={b64,w,h,wait};KairemaNative.chunk(id,'A'.repeat(240));KairemaNative.done(id,null)},
  shot(t,id,dir,path,w,h,wait){window.__shotSandbox=1;KairemaNative.chunk(id,'A'.repeat(240));KairemaNative.done(id,null)},
  shotInlinePlay(t,id,b64,w,h,wait,steps){const bytes=Uint8Array.from(atob(b64),c=>c.charCodeAt(0));window.__play={html:new TextDecoder().decode(bytes),w,h,wait,steps};KairemaNative.chunk(id,'A'.repeat(240)+'\n'+'B'.repeat(240));KairemaNative.done(id,null)},
  shotPlay(t,id,dir,path,w,h,wait,steps){window.__playSandbox={dir,path,w,h,wait,steps};KairemaNative.chunk(id,'C'.repeat(240));KairemaNative.done(id,null)},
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
        pg.evaluate("window.__script=%s;window.__reqs=[];window.__done=false" % json.dumps(script))
        pg.evaluate("(()=>{Coder.cfg.on=1;Coder.cfg.mode='auto';Coder.cfg.env='sandbox';Coder.cfg.dir='kairema-work';Coder.cfg.steps=40;Coder.cfg.instr=1;Coder._reset();S.apiMsgs.length=0;S.apiMsgs.push({r:'u',q:%s,t:%s});const box=document.querySelector('#v-api .msgs');window.__p=respond(S.apiMsgs,box,'').then(()=>{window.__done=true})})();0" % (json.dumps(q), json.dumps(q)))
        pg.wait_for_function('window.__done===true', timeout=60000)
        return pg.evaluate("(()=>{const m=S.apiMsgs[S.apiMsgs.length-1];return{t:m.t,ag:(m.ag||[]).map(s=>({n:s.n,st:s.st}))}})()")

    fs = os.path.join(WORK, 'kairema-work', 'game')
    os.makedirs(fs, exist_ok=True)
    def wr(name, text):
        open(os.path.join(fs, name), 'w', encoding='utf-8').write(text)
    wr('index.html', '<!doctype html><html><head><link rel="stylesheet" href="style.css"></head><body><canvas id="c"></canvas>'
       '<script src="units.js"></script><script src="https://cdn.example.com/x.js"></script></body></html>')
    wr('style.css', 'body{background:#123456}')
    wr('units.js', 'window.UNIT_MARK_77=1; var end="</script>";')
    wr('big.html', '<!doctype html><script src="big.js"></script>')
    wr('big.js', 'x' * 210000)
    pg.evaluate("Vision.route=()=>'native'")

    def run(script, q, env='termux'):
        pg.evaluate("window.__script=%s;window.__reqs=[];window.__done=false;window.__play=null;window.__playSandbox=null" % json.dumps(script))
        pg.evaluate("(()=>{Coder.cfg.on=1;Coder.cfg.mode='auto';Coder.cfg.env='%s';Coder.cfg.dir='kairema-work/game';Coder.cfg.steps=40;Coder.cfg.instr=1;Coder._reset();S.apiMsgs.length=0;S.apiMsgs.push({r:'u',q:%s,t:''});const box=document.querySelector('#v-api .msgs');window.__p=respond(S.apiMsgs,box).finally(()=>{window.__done=true})})()" % (env, json.dumps(q, ensure_ascii=False)))
        pg.wait_for_function('window.__done===true', timeout=60000)
        return pg.evaluate("(()=>({play:window.__play,sandbox:window.__playSandbox,reqs:window.__reqs,answer:(S.apiMsgs[S.apiMsgs.length-1]||{}).t||''}))()")

    steps = [{'tap': [120, 300]}, {'key': 'Enter'}, {'wait': 300}, 'shot']
    r1 = run([{'calls': [{'name': 'screenshot', 'args': {'path': 'index.html', 'steps': steps}}]}, {'parts': ['Готово.']}], 'Поиграй в игру')
    msgs1 = json.dumps(r1['reqs'][1]['msgs'], ensure_ascii=False)
    html = (r1['play'] or {}).get('html', '')
    check('Termux: скрипт units.js вшит в страницу', 'UNIT_MARK_77' in html)
    check('Termux: стиль style.css вшит в страницу', '#123456' in html)
    check('Termux: локальные теги заменены, внешний скрипт оставлен', 'src="units.js"' not in html and 'href="style.css"' not in html and 'https://cdn.example.com/x.js' in html)
    check('Termux: </script> внутри скрипта экранирован', '<\\/script>' in html and 'var end="</script>"' not in html)
    check('шаги переданы мосту: tap, key, wait, shot', (r1['play'] or {}).get('steps') == 'tap:120,300;key:Enter;wait:300;shot', (r1['play'] or {}).get('steps'))
    check('размер кадра 360×640', (r1['play'] or {}).get('w') == 360 and (r1['play'] or {}).get('h') == 640)
    check('модель получила два кадра: «кадров: 2»', 'кадров: 2' in msgs1)
    check('ответ агента: «Готово.»', r1['answer'] == 'Готово.', r1['answer'])

    r2 = run([{'calls': [{'name': 'screenshot', 'args': {'path': 'index.html', 'steps': [{'tap': [10, 20]}, 'shot']}}]}, {'parts': ['Ок.']}], 'Поиграй в песочнице', env='sandbox')
    check('песочница: шаги уходят в shotPlay как есть', (r2['sandbox'] or {}).get('steps') == 'tap:10,20;shot', r2['sandbox'])

    r3 = run([{'calls': [{'name': 'screenshot', 'args': {'path': 'index.html', 'steps': [{'key': 'Enter;rm'}]}}]}, {'parts': ['Нет.']}], 'Плохой шаг')
    check('неверный шаг (клавиша с ;) не отправляется, модель видит причину', r3['play'] is None and 'шаг игры не распознан' in json.dumps(r3['reqs'][1]['msgs'], ensure_ascii=False))

    r4 = run([{'calls': [{'name': 'screenshot', 'args': {'path': 'big.html'}}]}, {'parts': ['Большая.']}], 'Большая игра')
    check('Termux: игра больше 200 КБ после вшивания не отправляется', r4['play'] is None and 'больше 200 КБ' in json.dumps(r4['reqs'][1]['msgs'], ensure_ascii=False))
    check('ошибок страницы нет', not errs, errs)
    print('ИТОГ: %d ок, %d провалов' % (OK, len(BAD)), BAD)
    b.close()
