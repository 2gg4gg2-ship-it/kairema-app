"""Тест 0.62.0: метка «Бесплатная/Платная» у провайдеров, длинная модель не обрезается,
настройки показывают подключённых провайдеров по именам, чат открывается у последнего сообщения,
полоска агента не сдвигает последнее сообщение.
Запуск: python3 -I docs/tests/batch062.test.py   (нужен Chromium)"""
import os, json
from playwright.sync_api import sync_playwright
UI = os.path.abspath(os.path.join(os.path.dirname(__file__), '../../app/src/main/assets/ui/index.html'))
OK = 0; BAD = []
def check(n, c, i=''):
    global OK
    if c: OK += 1; print('ok  ', n)
    else: BAD.append(n); print('FAIL', n, i)
INIT = r"""if (window === window.top) {
 localStorage.setItem('ko','1'); localStorage.setItem('kna','1'); localStorage.setItem('kairema.welcome.v1','1'); localStorage.setItem('kairema.coder.seen','1');
 localStorage.setItem('kairema.providers.v1', JSON.stringify({c:[{id:'p1',name:'Токен-Харбор',model:'deepseek/deepseek-flash-free:long-model-name-that-must-wrap-fully',url:'https://api.groq.com/openai/v1',ok:true,free:true},{id:'p2',name:'OpenRouter',model:'gpt-x',url:'https://openrouter.ai/api/v1',ok:true,free:false}],s:[]}));
 localStorage.setItem('kact','p1');
 window.KairemaBridge = {hasKey:()=>true,cancel(){},copyText:()=>true,saveKey(){},deleteKey(){},termuxStatus:()=>'{}',setOrientation(){},agentKeep(){},agentNotify(){},chat(){},shell(){}};
}"""
LONG = "Строка сообщения для проверки прокрутки чата. " * 6
with sync_playwright() as p:
    b = p.chromium.launch(); ctx = b.new_context(viewport={'width': 360, 'height': 780}); ctx.add_init_script(INIT)
    pg = ctx.new_page(); errs = []; pg.on('pageerror', lambda e: errs.append(str(e))); pg.set_default_timeout(15000)
    pg.goto('file://' + UI); pg.wait_for_timeout(6500)
    pg.evaluate("document.querySelectorAll('[data-screen=onboarding]').forEach(x=>x.remove());show('api')"); pg.wait_for_timeout(500)
    # 1. чат открывается у последнего сообщения
    pg.evaluate("(t=>{S.apiMsgs=Array.from({length:30},(_,i)=>({r:i%2?'a':'u',t:i+'. '+t}));apiView()})(" + json.dumps(LONG, ensure_ascii=False) + ")")
    pg.wait_for_timeout(400)
    gap = pg.evaluate("(()=>{const m=document.querySelector('#v-api .msgs');return m.scrollHeight-m.scrollTop-m.clientHeight})()")
    check('чат открывается у последнего сообщения', gap <= 4, gap)
    # 2. полоска агента не прячет последнее сообщение
    pg.evaluate("Coder.cfg.on=1;Coder.toggle(1)"); pg.wait_for_timeout(500)
    gap = pg.evaluate("(()=>{const m=document.querySelector('#v-api .msgs');return m.scrollHeight-m.scrollTop-m.clientHeight})()")
    check('при включении агента последнее сообщение остаётся видно', gap <= 4, gap)
    pg.evaluate("Coder.toggle(0)"); pg.wait_for_timeout(500)
    gap = pg.evaluate("(()=>{const m=document.querySelector('#v-api .msgs');return m.scrollHeight-m.scrollTop-m.clientHeight})()")
    check('при выключении агента остаёмся внизу', gap <= 4, gap)
    # 3. провайдеры: метка цены и перенос модели
    pg.evaluate("openScreen('providers')"); pg.wait_for_timeout(600)
    tags = pg.evaluate("[...document.querySelectorAll('.card.pv .mdl-tag')].map(x=>x.textContent)")
    check('метка «Бесплатная» у бесплатного провайдера', 'Бесплатная' in tags, tags)
    check('метка «Платная» у платного провайдера', 'Платная' in tags, tags)
    ws = pg.evaluate("getComputedStyle(document.querySelector('.card.pv small')).whiteSpace")
    check('название модели переносится, без многоточия', ws == 'normal', ws)
    tr = pg.evaluate("getComputedStyle(document.querySelector('.card.pv small')).textOverflow")
    check('у модели нет text-overflow: ellipsis', tr != 'ellipsis', tr)
    pg.evaluate("show('set');setView()"); pg.wait_for_timeout(600)
    sub = pg.evaluate("(()=>{const e=document.querySelector('#v-set small[data-pvn]');return e?e.textContent:''})()")
    check('настройки показывают подключённых провайдеров по именам', 'Токен-Харбор' in sub and 'OpenRouter' in sub, sub)
    check('ошибок на странице нет', not errs, errs)
    b.close()
print(f'ИТОГ: {OK} ок, {len(BAD)} провалов', BAD)
raise SystemExit(1 if BAD else 0)
