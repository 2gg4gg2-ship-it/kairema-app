"""Тест 0.56.0: снимок страницы в режиме Termux. Файл агента читается через Termux (base64) и уходит в приложение целиком;
снимок делает мост shotInline. Проверяется: файл совпадает байт в байт, размер 360×640, ответ модели, лимит 200 КБ и
отсутствующий файл. Мост Termux подменён реальным bash в папке теста.
Запуск: python3 -I docs/tests/shot0560.test.py"""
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
    html = '<!doctype html><canvas id=c></canvas><script>document.getElementById("c").width=10;</script>КАЙРЕМА-ТЕСТ'
    open(os.path.join(fs, 'index.html'), 'w', encoding='utf-8').write(html)
    expected = base64.b64encode(html.encode('utf-8')).decode()
    open(os.path.join(fs, 'big.html'), 'w', encoding='utf-8').write('x' * 210000)
    pg.evaluate("Vision.route=()=>'native'")

    def run(script, q):
        pg.evaluate("window.__script=%s;window.__reqs=[];window.__done=false;window.__shotIn=null;window.__shotSandbox=0" % json.dumps(script))
        pg.evaluate("(()=>{Coder.cfg.on=1;Coder.cfg.mode='auto';Coder.cfg.env='termux';Coder.cfg.dir='kairema-work/game';Coder.cfg.steps=40;Coder.cfg.instr=1;Coder._reset();S.apiMsgs.length=0;S.apiMsgs.push({r:'u',q:%s,t:''});const box=document.querySelector('#v-api .msgs');window.__p=respond(S.apiMsgs,box).finally(()=>{window.__done=true})})()" % json.dumps(q, ensure_ascii=False))
        pg.wait_for_function('window.__done===true', timeout=60000)
        return pg.evaluate("(()=>({shot:window.__shotIn,sandbox:window.__shotSandbox,reqs:window.__reqs,answer:(S.apiMsgs[S.apiMsgs.length-1]||{}).t||''}))()")

    r1 = run([{'calls': [{'name': 'screenshot', 'args': {'path': 'index.html'}}]}, {'parts': ['Готово.']}], 'Сними игру')
    check('Termux: приложение получило файл целиком (base64 совпадает байт в байт)', bool(r1['shot']) and r1['shot']['b64'] == expected, (r1['shot'] or {}).get('b64', '')[:60])
    check('Termux: снимок из песочницы не вызывался', r1['sandbox'] == 0)
    check('Termux: размер 360×640 передан мосту', bool(r1['shot']) and r1['shot']['w'] == 360 and r1['shot']['h'] == 640, r1['shot'])
    check('модель получила результат: снимок передан следующим сообщением', 'передан тебе следующим сообщением' in json.dumps(r1['reqs'][1]['msgs'], ensure_ascii=False))
    check('ответ агента: «Готово.»', r1['answer'] == 'Готово.', r1['answer'])

    r2 = run([{'calls': [{'name': 'screenshot', 'args': {'path': 'big.html'}}]}, {'parts': ['Не вышло.']}], 'Сними большой')
    check('Termux: файл больше 200 КБ не отправляется, модель видит причину', r2['shot'] is None and 'больше 200 КБ' in json.dumps(r2['reqs'][1]['msgs'], ensure_ascii=False))

    r3 = run([{'calls': [{'name': 'screenshot', 'args': {'path': 'nope.html'}}]}, {'parts': ['Нет файла.']}], 'Сними несуществующий')
    check('Termux: несуществующий файл даёт понятную причину', r3['shot'] is None and 'не найден в папке Termux' in json.dumps(r3['reqs'][1]['msgs'], ensure_ascii=False))
    check('ошибок страницы нет', not errs, errs)
    print('ИТОГ: %d ок, %d провалов' % (OK, len(BAD)), BAD)
    b.close()
