"""Тест 0.58.0: компактный ход агента. Шесть шагов с авторазрешением дают ОДНУ группу «Выполнено 6 шагов»,
свёрнутую; внутри строки шагов без пузырей пользователя; подробности (команда, вывод) открываются по нажатию;
длинный вывод показан 20 строками с кнопкой «показать всё»; модель при этом получает полный вывод.
Окно разрешения: одна строка-вопрос, команда — по «Подробнее», кнопки «Разрешить», «Разрешить всегда для этого типа», «Отказать».
Запуск: python3 -I docs/tests/compact0580.test.py"""
import os, json, subprocess, tempfile
from playwright.sync_api import sync_playwright
UI = os.path.abspath(os.path.join(os.path.dirname(__file__), '../../app/src/main/assets/ui/index.html'))
OK = 0; BAD = []
def check(n, c, i=''):
    global OK
    if c: OK += 1; print('ok  ', n)
    else: BAD.append(n); print('FAIL', n, i)
WORK = tempfile.mkdtemp(prefix='cmp_')
os.makedirs(os.path.join(WORK, 'kairema-work'))
open(os.path.join(WORK, 'kairema-work', 'a.txt'), 'w').write('one\n')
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
LOOP = 'for i in $(seq 1 50); do echo ROW-$i; done'
with sync_playwright() as p:
    b = p.chromium.launch(); ctx = b.new_context(viewport={'width': 360, 'height': 780}); ctx.add_init_script(INIT)
    pg = ctx.new_page(); errs = []
    pg.on('pageerror', lambda e: errs.append(str(e))); pg.set_default_timeout(15000)
    pg.expose_function('hostShell', host_shell)
    pg.goto('file://' + UI); pg.wait_for_timeout(5500)
    pg.evaluate("document.querySelectorAll('[data-screen=onboarding]').forEach(x=>x.remove());S.apiMsgs.length=0;show('api')"); pg.wait_for_timeout(700)
    pg.evaluate("KairemaNative.tok('T0K')")
    check('по умолчанию вид «Кратко» (cfg.view=1)', pg.evaluate("Coder.cfg.view===1"))

    def run(script, q, mode='auto'):
        pg.evaluate("window.__script=%s;window.__reqs=[];window.__done=false" % json.dumps(script))
        pg.evaluate("(()=>{Coder.cfg.on=1;Coder.cfg.mode=%s;Coder.cfg.env='sandbox';Coder.cfg.dir='kairema-work';Coder.cfg.steps=40;Coder.cfg.instr=1;Coder._reset();S.apiMsgs.length=0;S.apiMsgs.push({r:'u',q:%s,t:''});const box=document.querySelector('#v-api .msgs');window.__p=respond(S.apiMsgs,box).finally(()=>{window.__done=true})})()" % (json.dumps(mode), json.dumps(q)))

    # 1. Шесть шагов: пять коротких и один с длинным выводом, между шагами есть пояснение
    script = [
        {'parts': ['\u0001Смотрю файлы.', 'Сначала посмотрю папку.'], 'calls': [{'name': 'run_command', 'args': {'command': 'ls'}}]},
        {'calls': [{'name': 'run_command', 'args': {'command': 'cat a.txt'}}]},
        {'calls': [{'name': 'run_command', 'args': {'command': 'grep one a.txt'}}]},
        {'calls': [{'name': 'run_command', 'args': {'command': LOOP}}]},
        {'calls': [{'name': 'run_command', 'args': {'command': "sed -i 's/one/two/' a.txt"}}]},
        {'calls': [{'name': 'run_command', 'args': {'command': 'pwd'}}]},
        {'parts': ['Готово: a.txt изменён.']}]
    users_before = pg.evaluate("document.querySelectorAll('#v-api .msg.u').length")
    run(script, 'Проверь папку и поправь файл')
    pg.wait_for_function('window.__done===true', timeout=60000)
    res = pg.evaluate("""(()=>{const last=[...document.querySelectorAll('#v-api .msg')].pop();
      const g=last.querySelectorAll('details.cdgrp');const rows=last.querySelectorAll('.cdgrp .cds');
      const m=S.apiMsgs[S.apiMsgs.length-1];
      return{groups:g.length,sum:g[0]?g[0].querySelector('summary').textContent:'',open:g[0]?g[0].open:null,
        rows:rows.length,rowsOpen:[...rows].filter(r=>r.open).length,
        labels:[...rows].map(r=>r.querySelector('.cdt1').textContent),
        say:last.querySelectorAll('.cdsay').length,sayText:[...last.querySelectorAll('.cdsay')].map(x=>x.textContent),
        answer:m.t||'',text:last.innerText}})()""")
    check('шесть шагов собраны в одну группу', res['groups'] == 1 and res['rows'] == 6, res)
    check('заголовок группы: «Выполнено 6 шагов»', res['sum'] == 'Выполнено 6 шагов', res['sum'])
    check('группа свёрнута после ответа', res['open'] is False, res['open'])
    check('строки шагов видны как «Запустил ls» и т.п.', 'Запустил ls' in res['labels'] and 'Запустил cat a.txt' in res['labels'] and 'Запустил pwd' in res['labels'], res['labels'])
    check('пояснение агента сохранено в группе (не отдельным пузырём)', res['say'] == 1 and 'Сначала посмотрю папку.' in res['sayText'][0], res['sayText'])
    check('в ленте нет пузырей пользователя от шагов агента', pg.evaluate("document.querySelectorAll('#v-api .msg.u').length") == users_before)
    check('строки шагов по умолчанию свёрнуты', res['rowsOpen'] == 0, res['rowsOpen'])
    check('текст итога на месте', res['answer'] == 'Готово: a.txt изменён.', res['answer'])
    check('в ленте не видно полного вывода (ROW-30 не показан)', 'ROW-30' not in res['text'])

    # 2. Раскрыть группу, потом строку с длинным выводом
    SHOTS=os.environ.get('SHOTS_DIR')
    if SHOTS: pg.locator('#v-api .msg').last.scroll_into_view_if_needed(); pg.screenshot(path=os.path.join(SHOTS,'compact_group_closed.png'))
    pg.locator('#v-api .msg').last.locator('.cdgrp > summary').click()
    check('группа раскрывается по нажатию', pg.evaluate("document.querySelector('#v-api .msg:last-of-type .cdgrp')") is not None and pg.locator('#v-api .cdgrp').first.evaluate("d=>d.open"))
    long_row = pg.evaluate("""(()=>{const r=[...document.querySelectorAll('#v-api .cdgrp .cds')].find(d=>{const p=d.querySelector('pre');return p&&p.textContent.includes('ROW-1')});
      if(r){r.querySelector('summary').scrollIntoView();} return !!r})()""")
    check('строка с длинным выводом найдена', long_row)
    pg.locator('#v-api .cdgrp .cds', has=pg.locator('pre', has_text='ROW-1')).first.locator('summary').click()
    lines = pg.locator('#v-api .cdgrp .cds', has=pg.locator('pre', has_text='ROW-1')).first.locator('pre').evaluate("p=>p.textContent.split('\\n').length")
    check('длинный вывод показан 20 строками', lines <= 20, lines)
    more = pg.locator('#v-api .cdgrp .cds', has=pg.locator('pre', has_text='ROW-1')).first.locator('.cdmore')
    check('есть кнопка «показать всё (N)»', more.count() == 1 and 'показать всё' in more.inner_text(), more.count())
    more.click()
    full = pg.locator('#v-api .cdgrp .cds', has=pg.locator('pre', has_text='ROW-1')).first.locator('pre').evaluate("p=>p.textContent")
    check('после «показать всё» виден ROW-50', 'ROW-50' in full)
    if SHOTS: pg.locator('#v-api .msg').last.scroll_into_view_if_needed(); pg.screenshot(path=os.path.join(SHOTS,'compact_row_open.png'))

    # 3. Модель получила полный вывод (история для модели не урезана отображением)
    req = pg.evaluate("window.__reqs[window.__reqs.length-1]")
    blob = json.dumps(req['msgs'], ensure_ascii=False)
    check('модель в последнем запросе видит ROW-50 (полный вывод)', 'ROW-50' in blob)
    check('модель видит результат инструмента (строка роли tool есть)', '"tool"' in blob or 'tool_call' in blob or 'results' in blob)

    # 4. Окно разрешения: одна строка, команда по «Подробнее»
    pg.evaluate("window.__script=%s;window.__reqs=[];window.__done=false" % json.dumps([
        {'calls': [{'name': 'run_command', 'args': {'command': 'touch made.txt'}}]},
        {'parts': ['Создал файл.']}]))
    pg.evaluate("(()=>{Coder.cfg.on=1;Coder.cfg.mode='edit';Coder.cfg.env='sandbox';Coder.cfg.dir='kairema-work';Coder.cfg.steps=40;Coder.cfg.instr=1;Coder._reset();S.apiMsgs.length=0;S.apiMsgs.push({r:'u',q:'Создай файл',t:''});const box=document.querySelector('#v-api .msgs');window.__p=respond(S.apiMsgs,box).finally(()=>{window.__done=true})})()")
    pg.wait_for_selector('.sheet [data-y]')
    line = pg.locator('.sheet .cdq').inner_text()
    check('в окне разрешения одна строка-вопрос с командой', '$ touch made.txt' in line, line)
    check('команда свёрнута: блок «Подробнее» закрыт', pg.locator('.sheet .cdpd').evaluate("d=>d.open") is False)
    check('кнопки: «Отказать», «Разрешить», «Разрешить всегда для этого типа»', pg.locator('.sheet [data-n]').inner_text() == 'Отказать' and pg.locator('.sheet [data-y]').inner_text() == 'Разрешить' and 'всегда для этого типа' in pg.locator('.sheet [data-a]').inner_text())
    pg.locator('.sheet .cdpd > summary').click()
    check('«Подробнее» раскрывает команду', pg.locator('.sheet .cdp').is_visible() and 'touch made.txt' in pg.locator('.sheet .cdp').inner_text())
    pg.locator('.sheet [data-y]').click()
    pg.wait_for_function('window.__done===true', timeout=60000)
    check('после «Разрешить» файл создан', os.path.exists(os.path.join(WORK, 'kairema-work', 'made.txt')))

    check('ошибок страницы нет', not errs, errs)
    print('ИТОГ: %d ок, %d провалов' % (OK, len(BAD)), BAD)
    b.close()
