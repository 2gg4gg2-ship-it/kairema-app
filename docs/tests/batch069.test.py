"""Тест 0.67.0: шторка слева. Кнопка меню в шапке чата и свайп от левого края открывают шторку,
в ней список чатов из того же хранилища, «Новый чат» и переходы в «Терминал» и «Настройки»; клик по затемнению закрывает.
Запуск: python3 -I docs/tests/batch069.test.py   (нужен Chromium)"""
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
    check('кнопка меню в шапке чата есть', pg.evaluate("!!document.querySelector('#v-api [data-drw]')"))
    pg.click('#v-api [data-drw]'); pg.wait_for_timeout(450)
    check('шторка открывается кнопкой меню', pg.evaluate("!!document.querySelector('.drw.on')"))
    tr = pg.evaluate("getComputedStyle(document.querySelector('.drw-p')).transform")
    check('панель на месте (без сдвига)', tr in ('none', 'matrix(1, 0, 0, 1, 0, 0)'), tr)
    n = pg.evaluate("document.querySelectorAll('.drw-l .drw-r').length")
    total = pg.evaluate("Chx.load(), Chx.list.length")
    check('список чатов совпадает с хранилищем', n == total, (n, total))
    h = pg.evaluate("Math.min(...[...document.querySelectorAll('.drw-r')].map(e=>e.getBoundingClientRect().height))")
    check('строки шторки не ниже 48 px', h >= 48, h)
    pg.mouse.click(340, 350); pg.wait_for_timeout(450)
    check('клик по затемнению закрывает шторку', not pg.evaluate("!!document.querySelector('.drw')"))
    # свайп от левого края
    pg.evaluate("""(()=>{const t=(x,y)=>new Touch({identifier:1,target:document.body,clientX:x,clientY:y});
      document.body.dispatchEvent(new TouchEvent('touchstart',{bubbles:true,touches:[t(5,300)]}));
      document.body.dispatchEvent(new TouchEvent('touchmove',{bubbles:true,touches:[t(120,305)]}));
      document.body.dispatchEvent(new TouchEvent('touchend',{bubbles:true,touches:[]}));})()""")
    pg.wait_for_timeout(450)
    check('свайп от левого края открывает шторку', pg.evaluate("!!document.querySelector('.drw.on')"))
    pg.evaluate("Drw.close()"); pg.wait_for_timeout(450)
    # переход в настройки
    pg.click('#v-api [data-drw]'); pg.wait_for_timeout(450)
    pg.evaluate("[...document.querySelectorAll('.drw-f .drw-r')].find(e=>e.textContent.includes('Настройки')).click()"); pg.wait_for_timeout(800)
    check('«Настройки» из шторки открывает экран настроек', pg.evaluate("document.querySelector('#v-set')&&getComputedStyle(document.querySelector('#v-set')).display!=='none'"))
    check('ошибок на странице нет', not errs, errs)
    b.close()
print(f'ИТОГ: {OK} ок, {len(BAD)} провалов', BAD)
raise SystemExit(1 if BAD else 0)
