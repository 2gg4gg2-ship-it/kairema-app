"""Тест 0.66.2: межстрочный интервал ответов 1.5, шаг «Открыть Termux» в проверке (моста нет в браузере — проверяем код и отсутствие ошибок).
Запуск: python3 -I docs/tests/batch068.test.py   (нужен Chromium)"""
import os
from playwright.sync_api import sync_playwright
UI = os.path.abspath(os.path.join(os.path.dirname(__file__), '../../app/src/main/assets/ui/index.html'))
OK = 0; BAD = []
def check(n, c, i=''):
    global OK
    if c: OK += 1; print('ok  ', n)
    else: BAD.append(n); print('FAIL', n, i)
INIT = open(os.path.join(os.path.dirname(__file__), 'batch063.test.py'), encoding='utf-8').read().split('INIT = r"""')[1].split('"""')[0]
with sync_playwright() as p:
    b = p.chromium.launch(); ctx = b.new_context(viewport={'width': 360, 'height': 700}); ctx.add_init_script(INIT)
    pg = ctx.new_page(); errs = []; pg.on('pageerror', lambda e: errs.append(str(e))); pg.set_default_timeout(15000)
    pg.goto('file://' + UI); pg.wait_for_timeout(6500)
    pg.evaluate("document.querySelectorAll('[data-screen=onboarding]').forEach(x=>x.remove())")
    pg.evaluate("show('api')"); pg.wait_for_timeout(500)
    lh = pg.evaluate("(()=>{const e=document.createElement('div');e.className='msg a';e.innerHTML='<div class=\"bd\">т</div>';document.querySelector('#v-api').append(e);const v=getComputedStyle(e).lineHeight;const fs=parseFloat(getComputedStyle(e).fontSize);e.remove();return parseFloat(v)/fs})()")
    check('межстрочный интервал ответа около 1.5', lh is not None and 1.45 <= lh <= 1.55, lh)
    check('ошибок на странице нет', not errs, errs)
    b.close()
print(f'ИТОГ: {OK} ок, {len(BAD)} провалов', BAD)
raise SystemExit(1 if BAD else 0)
