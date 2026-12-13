"""Тест 0.55.4: один блок размышления на весь ответ агента. Ответ из трёх раундов (каждый с размышлением и вызовом
инструмента) даёт ОДИН блок details.think, внутри шаги всех раундов, заголовок «Размышление: N с», блок свёрнут.
Запуск: python3 -I docs/tests/think0560.test.py"""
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

    # три раунда в одном ответе: размышление + вызов инструмента в каждом, потом итог
    pg.evaluate("window.__script=%s;window.__reqs=[];window.__done=false" % json.dumps([
        {'parts': ['\u0001Раунд один: смотрю содержимое папки.'], 'calls': [{'name': 'run_command', 'args': {'command': 'ls'}}]},
        {'parts': ['\u0001Раунд два: проверяю текущую директорию.'], 'calls': [{'name': 'run_command', 'args': {'command': 'pwd'}}]},
        {'parts': ['\u0001Раунд три: собираю итог.', 'Готово.']}]))
    pg.evaluate("(()=>{Coder.cfg.on=1;Coder.cfg.mode='auto';Coder.cfg.env='sandbox';Coder.cfg.dir='kairema-work';Coder.cfg.steps=40;Coder.cfg.instr=1;Coder._reset();S.apiMsgs.length=0;S.apiMsgs.push({r:'u',q:'Посмотри папку',t:''});const box=document.querySelector('#v-api .msgs');window.__p=respond(S.apiMsgs,box).finally(()=>{window.__done=true})})()")
    pg.wait_for_function('window.__done===true', timeout=60000)
    res = pg.evaluate("""(()=>{const last=[...document.querySelectorAll('#v-api .msg')].pop();
      const thinks=[...last.querySelectorAll('details.think')];const e=thinks[0]||null;
      const m=S.apiMsgs[S.apiMsgs.length-1];
      return{n:thinks.length,sum:e?e.querySelector('summary').textContent:'',open:e?e.open:null,
        steps:e?e.querySelectorAll('.tk-st').length:0,think:(last._tk&&last._tk.think)||'',answer:m.t||''}})()""")
    check('в ответе ровно один блок размышления (а не по одному на раунд)', res['n'] == 1, res['n'])
    check('все три раунда размышления попали в один блок', all(x in res['think'] for x in ['Раунд один', 'Раунд два', 'Раунд три']), res['think'][:200])
    check('после ответа блок свёрнут', res['open'] is False, res['open'])
    check('заголовок после ответа: «Размышление: N с»', 'Размышление: ' in res['sum'] and 'Думаю' not in res['sum'], res['sum'])
    check('в развёрнутом виде шаги всех раундов (≥3)', res['steps'] >= 3, res['steps'])
    check('ответ агента: «Готово.»', res['answer'] == 'Готово.', res['answer'])
    check('ошибок страницы нет', not errs, errs)
    print('ИТОГ: %d ок, %d провалов' % (OK, len(BAD)), BAD)
    b.close()
