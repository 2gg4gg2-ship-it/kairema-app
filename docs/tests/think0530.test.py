"""Тест 0.53.0: размышления как у Claude. Длинный ход без пустых строк режется на шаги, заголовок «Думает… N с»,
после ответа «Размышление: N с» и свёрнуто; агент («Кайрема», ход с инструментами) показывает размышления тем же блоком,
а в ответ они не попадают. Правило для модели добавлено в системную подсказку.
Мост подменён: модель отдаёт куски из сценария. Запуск: python3 -I docs/tests/think0530.test.py"""
import os, json, subprocess, tempfile, shutil, re
from playwright.sync_api import sync_playwright
UI = os.path.abspath(os.path.join(os.path.dirname(__file__), '../../app/src/main/assets/ui/index.html'))
OK = 0; BAD = []
def check(n, c, i=''):
    global OK
    if c: OK += 1; print('ok  ', n)
    else: BAD.append(n); print('FAIL', n, i)
WORK = tempfile.mkdtemp(prefix='think_')
PROJ = os.path.join(WORK, 'kairema-work')
os.makedirs(PROJ)
open(os.path.join(PROJ, 'a.py'), 'w').write('x = 1\n')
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
 window.KairemaBridge = {hasKey:()=>true,cancel(){},copyText:()=>true,saveKey(){},deleteKey(){},termuxStatus:()=>'{}',setOrientation(){},
  agentKeep(){},agentNotify(){},
  chat(id,prov,msgs){const P=JSON.parse(prov),M=JSON.parse(msgs);
   const t=window.__script.shift()||{parts:['(конец сценария)']};window.__reqs.push({prov:P,msgs:M});
   setTimeout(()=>{(t.parts||[]).forEach(c=>{if(c)KairemaNative.chunk(id,c)});KairemaNative.done(id,null)},10)},
  shell(id,cmd,to){window.hostShell(cmd).then(j=>{const r=JSON.parse(j);KairemaNative.chunk(id,r.out+'\n\u0001exit:'+r.code);KairemaNative.done(id,null)})}};
}"""
LONG = ("Looking at the request, the user wants the chat to show reasoning like Claude does. "
        "First I need to check how the thinking chunks arrive from the provider. "
        "They come as a single stream without blank lines, so the steps logic sees one paragraph. "
        "Then the title is the first sentence, which is in English and very long. "
        "The fix is to split the stream into short groups of sentences. "
        "Each group becomes a step with its own title. "
        "The body of a step is short and can be opened on tap. "
        "After the answer starts, the block collapses and shows the time. "
        "The agent path must use the same block, and the answer text must not contain the reasoning at all. "
        "Finally I check the result on a phone sized viewport.")
with sync_playwright() as p:
    b = p.chromium.launch(); ctx = b.new_context(viewport={'width': 360, 'height': 780}); ctx.add_init_script(INIT)
    pg = ctx.new_page(); errs = []
    pg.on('pageerror', lambda e: errs.append(str(e))); pg.set_default_timeout(15000)
    pg.expose_function('hostShell', host_shell)
    pg.goto('file://' + UI); pg.wait_for_timeout(5500)
    pg.evaluate("document.querySelectorAll('[data-screen=onboarding]').forEach(x=>x.remove());S.apiMsgs.length=0;show('api')"); pg.wait_for_timeout(700)

    # 1. разбор без пустых строк
    st = pg.evaluate("Tools.steps(%r)" % LONG)
    check('без пустых строк: текст режется на несколько шагов', len(st) >= 4, len(st))
    check('без пустых строк: тело каждого шага не больше 260 символов', all(len(x['b']) <= 260 for x in st), [len(x['b']) for x in st])
    check('без пустых строк: заголовок каждого шага короткий', all(len(x['t']) <= 71 for x in st), [x['t'] for x in st])

    # 2. блок в чате: «Думает… N с» → «Размышление: N с», свёрнуто
    r = pg.evaluate("""(async()=>{
      const box=document.createElement('div');box.className='msgs';const d=document.createElement('div');d.className='msg';d.innerHTML='<div class="bd"></div>';box.append(d);document.body.append(box);
      const m={};Tools.thought(d,m,%r);await new Promise(r=>setTimeout(r,60));
      const e=d.querySelector('details.think');const run=e.querySelector('summary').textContent;
      await new Promise(r=>setTimeout(r,1100));const run2=e.querySelector('summary').textContent;
      Tools.thoughtDone(d);const done=e.querySelector('summary').textContent;const open=e.open;const n=e.querySelectorAll('.tk-st').length;
      Tools.thoughtDone(d);const done2=e.querySelector('summary').textContent;box.remove();
      return{run,run2,done,open,n,done2}})()""" % LONG)
    check('во время размышления: «Думает… N с»', 'Думает' in r['run'] and re.search(r'\d+ с', r['run']), r)
    check('во время размышления: секунды растут', 'Думает' in r['run2'] and re.search(r'[2-9] с', r['run2']), r)
    check('по окончании: «Размышление: N с»', re.search(r'Размышление: \d+ с', r['done']) is not None, r)
    check('по окончании: блок свёрнут', r['open'] is False, r)
    check('по окончании: шаги сохранены (больше 3)', r['n'] >= 4, r)
    check('повторный вызов не меняет заголовок', re.search(r'Размышление: \d+ с', r['done2']) is not None and r['done2'] == r['done'], r)

    # 3. правило для модели в системной подсказке
    check('системная подсказка: правило размышлений', 'РАЗМЫШЛЕНИЯ' in pg.evaluate("Tools.sysx(null)") and 'жирном' in pg.evaluate("Tools.thinkRule"))

    # 4. агент: размышления идут в блок, в ответ не попадают
    pg.evaluate("window.__script=%s" % json.dumps([{'parts': ['\u0001' + LONG, 'Готово: файл проверен.']}]))
    pg.evaluate("(()=>{Coder.cfg.on=1;Coder.cfg.mode='auto';Coder.cfg.env='sandbox';Coder.cfg.dir='kairema-work';Coder.cfg.steps=40;Coder.cfg.instr=1;Coder._reset();S.apiMsgs.length=0;S.apiMsgs.push({r:'u',q:'Проверь файл',t:'Проверь файл'});const box=document.querySelector('#v-api .msgs');window.__done=false;window.__p=respond(S.apiMsgs,box,'').then(()=>{window.__done=true})})();0")
    pg.wait_for_function('window.__done===true', timeout=60000)
    a = pg.evaluate("""(()=>{const m=S.apiMsgs[S.apiMsgs.length-1];const ds=[...document.querySelectorAll('#v-api .msg.a')];const d=ds[ds.length-1];
      const e=d.querySelector('details.think');return{t:m.t,err:!!m.err,hasBlock:!!e,sum:e?e.querySelector('summary').textContent:'',open:e?e.open:null,steps:e?e.querySelectorAll('.tk-st').length:0}})()""")
    check('агент: ответ без текста размышлений', a['t'] == 'Готово: файл проверен.' and not a['err'], a)
    check('агент: размышления показаны блоком', a['hasBlock'] and a['steps'] >= 4, a)
    check('агент: блок свёрнут и подписан временем', re.search(r'Размышление: \d+ с', a['sum']) is not None and a['open'] is False, a)

    # 5. агент без размышлений: блока нет
    pg.evaluate("window.__script=%s" % json.dumps([{'parts': ['Просто ответ.']}]))
    pg.evaluate("(()=>{S.apiMsgs.length=0;S.apiMsgs.push({r:'u',q:'Ещё',t:'Ещё'});const box=document.querySelector('#v-api .msgs');window.__done=false;respond(S.apiMsgs,box,'').then(()=>{window.__done=true})})();0")
    pg.wait_for_function('window.__done===true', timeout=60000)
    n0 = pg.evaluate("(()=>{const m=S.apiMsgs[S.apiMsgs.length-1];return{t:m.t,blocks:document.querySelectorAll('#v-api .msg.a details.think').length}})()")
    check('агент без размышлений: блока нет, ответ пришёл', n0['t'] == 'Просто ответ.' and n0['blocks'] == 1, n0)

    check('страница без ошибок', not errs, errs)
    b.close()
print('ИТОГ: %d ок, %d провалов' % (OK, len(BAD)))
if BAD: print('провалы:', BAD); raise SystemExit(1)
