"""Тест 0.66.2: тап по полоске агента открывает «Журнал агента»: шаги последнего запуска, откат тем же кодом
(«Откатить к точке») или «Откатывать нечего», кнопка «Настройки агента». Кнопки журнала не ниже 48 dp.
Запуск: python3 -I docs/tests/batch067.test.py   (нужен Chromium)"""
import os
from playwright.sync_api import sync_playwright
UI = os.path.abspath(os.path.join(os.path.dirname(__file__), '../../app/src/main/assets/ui/index.html'))
OK = 0; BAD = []
def check(n, c, i=''):
    global OK
    if c: OK += 1; print('ok  ', n)
    else: BAD.append(n); print('FAIL', n, i)
INIT = open(os.path.join(os.path.dirname(__file__), 'batch063.test.py'), encoding='utf-8').read().split('INIT = r"""')[1].split('"""')[0]
SEED = """(()=>{Chx.cur.msgs=[{r:'u',q:'привет',t:'привет'},{r:'a',t:'готово',ag:[
 {k:'tool',n:'read',h:'читает a.txt',st:'ok'},{k:'tool',n:'write',h:'пишет b.txt',st:'err'}],cp:null,wd:null}]})()"""
with sync_playwright() as p:
    b = p.chromium.launch(); ctx = b.new_context(viewport={'width': 360, 'height': 700}); ctx.add_init_script(INIT)
    pg = ctx.new_page(); errs = []; pg.on('pageerror', lambda e: errs.append(str(e))); pg.set_default_timeout(15000)
    pg.goto('file://' + UI); pg.wait_for_timeout(6500)
    pg.evaluate("document.querySelectorAll('[data-screen=onboarding]').forEach(x=>x.remove())")
    pg.evaluate("show('api')"); pg.wait_for_timeout(500)
    pg.evaluate("(()=>{const b=document.querySelector('[data-coder]');if(b&&!b.classList.contains('on'))b.click()})()")
    pg.wait_for_timeout(500)
    pg.evaluate(SEED); pg.wait_for_timeout(100)
    pg.evaluate("(()=>{const x=document.querySelector('.cdb');if(x)x.click()})()"); pg.wait_for_timeout(600)
    h = pg.evaluate("(()=>{const h=document.querySelector('.sheet h2');return h?h.textContent:null})()")
    check('тап по полоске агента открывает «Журнал агента»', h == 'Журнал агента', h)
    rows = pg.evaluate("document.querySelectorAll('.sheet .cdjs').length")
    check('в журнале два шага последнего запуска', rows == 2, rows)
    none = pg.evaluate("document.querySelector('.sheet .cdjr').textContent")
    check('без точки и правок: «Откатывать нечего»', 'Откатывать нечего' in none, none)
    pg.evaluate("(()=>{Chx.cur.msgs[1].cp={h:'abcdef1234',dir:'/x'}})()")
    pg.evaluate("(()=>{document.querySelector('.sheet [data-x]').click()})()"); pg.wait_for_timeout(400)
    pg.evaluate("(()=>{const x=document.querySelector('.cdb');if(x)x.click()})()"); pg.wait_for_timeout(600)
    btn = pg.evaluate("[...document.querySelectorAll('.sheet .cdjr button')].map(b=>[b.textContent,getComputedStyle(b).minHeight])")
    check('есть «Откатить к точке» и кнопки не ниже 48 dp', any('Откатить к точке' in t for t,_ in btn) and all(mh in ('48px',) for _,mh in btn), btn)
    pg.evaluate("(()=>{const b=[...document.querySelectorAll('.sheet button')].find(b=>b.textContent.includes('Настройки агента'));if(b)b.click()})()"); pg.wait_for_timeout(600)
    ph = pg.evaluate("(()=>{const h=document.querySelector('.sheet h2');return h?h.textContent:null})()")
    check('кнопка «Настройки агента» открывает прежнюю панель', ph == 'Агент-программист', ph)
    check('ошибок на странице нет', not errs, errs)
    b.close()
print(f'ИТОГ: {OK} ок, {len(BAD)} провалов', BAD)
raise SystemExit(1 if BAD else 0)
