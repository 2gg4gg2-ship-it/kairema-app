"""Тест 0.55.1: команды в режиме агента. Модель пишет команду блоком кода — агент один раз возвращает её к инструменту
run_command (скрытая подсказка, в чат не попадает). Блоки shell в ответе агента сворачиваются, кнопки «▶ Выполнить» нет,
результат в чат пользователем не отправляется. Мост подменён, команды выполняются реальным bash в папке теста.
Запуск: python3 -I docs/tests/cmd0556.test.py"""
import os, json, subprocess, tempfile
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

    # 1. команда блоком кода → подсказка → run_command
    r1 = run([
        {'parts': ['Сделаю так:\n```bash\nls -la\n```']},
        {'calls': [{'name': 'run_command', 'args': {'command': 'ls'}}]},
        {'parts': ['Готово.']}], 'Посмотри файлы')
    msgs2 = json.dumps(pg.evaluate("window.__reqs")[1]['msgs'], ensure_ascii=False)
    check('подсказка: модель получает просьбу использовать run_command (скрыто от пользователя)', 'Не пиши команды блоками кода' in msgs2)
    check('подсказка: в чате пользователя её нет', 'Не пиши команды блоками кода' not in pg.evaluate("document.querySelector('#v-api').innerText"))
    check('команда выполнена инструментом (карточка run_command ok)', any(a['n'] == 'run_command' and a['st'] == 'ok' for a in r1['ag']), r1)
    check('ответ агента: «Готово.»', r1['t'] == 'Готово.', r1['t'])
    check('кнопки «▶ Выполнить» в чате агента нет', pg.evaluate("[...document.querySelectorAll('#v-api .rb')].filter(x=>/Выполнить/.test(x.textContent)).length") == 0)
    check('результат команды не отправлен в чат как сообщение пользователя', not any('Result of the command' in (x.get('q') or '') or 'Result of the command' in (x.get('t') or '') for x in pg.evaluate("S.apiMsgs")))

    # 2. после двух подсказок блок команды скрыт, кнопки нет
    r2 = run([
        {'parts': ['```bash\nrm -rf x\n```']},
        {'parts': ['```bash\nls\n```']},
        {'parts': ['Вот команда:\n```bash\npwd\n```']}], 'Ещё')
    check('после лимита подсказок ответ закрыт', r2['t'].startswith('Вот команда'), r2['t'])
    check('блок shell скрыт за сворачиваемой строкой', pg.evaluate("!!document.querySelector('#v-api details.hidcode summary')"))
    check('скрытый блок закрыт по умолчанию', pg.evaluate("!document.querySelector('#v-api details.hidcode').open"))
    check('кнопки «▶ Выполнить» нет и во втором ответе', pg.evaluate("[...document.querySelectorAll('#v-api .rb')].filter(x=>/Выполнить/.test(x.textContent)).length") == 0)
    check('страница без ошибок', not errs, errs)
    b.close()
print('ИТОГ: %d ок, %d провалов' % (OK, len(BAD)))
if BAD: print('провалы:', BAD); raise SystemExit(1)
