"""Тест 0.69.0 (настройки): один профиль с почтой один раз; у «Вибро» и «Звуки» стрелка; бейдж «Дополнительно» виден только свёрнутым;
«О приложении» — «Лицензии, благодарности и контакты»; «Закладки» не в настройках; «Тема» в настройках открывает выбор из трёх тем;
«Очистить» у больших файлов — красная кнопка (если файлы есть). Запуск: python3 -I docs/tests/batch071a.test.py"""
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
    pg.evaluate("show('set')"); pg.wait_for_timeout(800)
    n_pf = pg.evaluate("document.querySelectorAll('#v-set .sx-id .card.pf').length")
    check('профиль один', n_pf == 1, n_pf)
    check('отдельной строки «Аккаунт» нет', pg.evaluate("document.querySelectorAll('#v-set [data-acc]').length") == 0)
    check('почта выводится один раз', pg.evaluate("(()=>{const t=[...document.querySelectorAll('#v-set *')].filter(e=>e.children.length===0&&/@/.test(e.textContent));return t.length})()") <= 1)
    check('у «Вибро» есть стрелка', pg.evaluate("!!document.querySelector('#v-set [data-feel] > svg:last-child')"))
    check('у «Звуки» есть стрелка', pg.evaluate("!!document.querySelector('#v-set [data-feels] > svg:last-child')"))
    about = pg.evaluate("(()=>{const e=document.querySelector('#v-set [data-go=\"about\"] small');return e&&e.textContent})()")
    check('подпись «О приложении» верная', about == 'Лицензии, благодарности и контакты', about)
    check('строки «Закладки» в настройках нет', pg.evaluate("!document.querySelector('#v-set [data-org-s]')"))
    em = pg.evaluate("(()=>{const h=document.querySelector('#v-set .sx-ah');if(!h)return null;const e=h.querySelector('em');return e?getComputedStyle(e).display:'нет'})()")
    if em is not None:
        check('свёрнуто: бейдж виден', em != 'none', em)
        pg.evaluate("document.querySelector('#v-set .sx-ah').click()"); pg.wait_for_timeout(400)
        em2 = pg.evaluate("getComputedStyle(document.querySelector('#v-set .sx-ah em')).display")
        check('раскрыто: бейдж скрыт, остаётся стрелка', em2 == 'none', em2)
        pg.evaluate("document.querySelector('#v-set .sx-ah').click()"); pg.wait_for_timeout(200)
    else:
        print('    (секции «Дополнительно» нет в этом стенде — проверка пропущена)')
    check('строка «Тема» в настройках есть', pg.evaluate("!!document.querySelector('#v-set [data-theme]')"))
    pg.evaluate("document.querySelector('#v-set [data-theme]').click()"); pg.wait_for_timeout(400)
    check('«Тема» открывает выбор из трёх тем', pg.evaluate("document.querySelectorAll('#tl2 .sr').length") == 3)
    pg.evaluate("document.querySelector('.sheet-bg')&&document.querySelector('.sheet-bg').remove()")
    rg = pg.evaluate("!!document.querySelector('#v-set [data-ragc]')")
    if rg:
        check('«Очистить» у больших файлов — красная кнопка', pg.evaluate("!!document.querySelector('#v-set [data-ragc] .sx-clr')"))
        check('у больших файлов иконка не корзина', pg.evaluate("!document.querySelector('#v-set [data-ragc] .si path[d*=\"M3 6\"]')"))
    else:
        print('    (больших файлов нет в стенде — проверка «Очистить» пропущена)')
    check('ошибок на странице нет', not errs, errs)
    b.close()
print(f'ИТОГ: {OK} ок, {len(BAD)} провалов', BAD)
raise SystemExit(1 if BAD else 0)
