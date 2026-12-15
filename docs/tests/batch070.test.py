"""Тест 0.68.0: в шапке чата только кнопка меню; шторка: «Новый чат», «Поиск», «Проекты», «Все чаты», «Тема», «Настройки»
(терминала нет); меню чата: Закрепить, Переименовать, Клонировать, Поделиться, Перейти в проект, Удалить — открывается поверх шторки;
проекты создаются, чат переходит в проект, проект открывается списком; «Тема» открыта из шторки, в настройках её строки нет.
Запуск: python3 -I docs/tests/batch070.test.py   (нужен Chromium)"""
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
    # два чата для проверки
    pg.evaluate("""(()=>{Chx.load();for(const t of ['Первый чат','Второй чат']){const c=Chx.fresh();c.title=t;c.named=1;c.msgs=[{r:'u',t:'вопрос',q:'вопрос'},{r:'a',t:'ответ'}];c.ts=Date.now();Chx.list.push(c)}Chx.persist()})()""")
    pg.evaluate("show('api')"); pg.wait_for_timeout(500)
    top = pg.evaluate("[...document.querySelectorAll('#v-api .top > *')].map(e=>e.getAttribute('data-drw')!==null?'menu':e.tagName)")
    check('в шапке чата только кнопка меню', top == ['menu'], top)
    vis = pg.evaluate("(()=>{const e=document.querySelector('#v-api [data-drw]');const r=e.getBoundingClientRect();return [r.width,r.height,getComputedStyle(e).display]})()")
    check('кнопка меню видима (не меньше 40 dp)', vis[0] >= 40 and vis[1] >= 40 and vis[2] != 'none', vis)
    ico = pg.evaluate("(()=>{const p=document.querySelector('#v-api [data-drw] svg path');return !!p&&p.getBoundingClientRect().width>0})()")
    check('у кнопки меню есть значок', ico)
    pg.click('#v-api [data-drw]'); pg.wait_for_timeout(450)
    pg.screenshot(path='/tmp/claude-0/-home-claude/b7c70303-2355-534f-a00b-a398943955b4/scratchpad/drw_070_list.png')
    labels = pg.evaluate("[...document.querySelectorAll('.drw-a .drw-r, .drw-f .drw-r')].map(e=>e.querySelector('b').textContent)")
    check('в шторке нет «Терминала»', 'Терминал' not in labels, labels)
    check('в шторке есть «Новый чат», «Проекты», «Все чаты», «Тема», «Настройки»', all(x in labels for x in ['Новый чат','Проекты','Все чаты','Тема','Настройки']), labels)
    n = pg.evaluate("document.querySelectorAll('.drw-l .drw-r').length")
    check('список чатов совпадает с хранилищем', n == pg.evaluate("Chx.list.length"), n)
    # меню чата поверх шторки
    pg.evaluate("document.querySelector('.drw-l .drw-r .drw-dots').click()"); pg.wait_for_timeout(300)
    items = pg.evaluate("[...document.querySelectorAll('.pbg .pi2 span')].map(e=>e.textContent)")
    check('меню чата: нужные шесть пунктов', items == ['Закрепить','Переименовать','Клонировать','Поделиться','Перейти в проект','Удалить'], items)
    pg.screenshot(path='/tmp/claude-0/-home-claude/b7c70303-2355-534f-a00b-a398943955b4/scratchpad/drw_070_menu.png')
    on_top = pg.evaluate("(()=>{const r=document.querySelector('.pbg .pop').getBoundingClientRect();const e=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);return !!(e&&e.closest('.pbg'))})()")
    check('меню чата нажимается поверх шторки', on_top)
    pg.evaluate("document.querySelector('.pbg .pi2').click()"); pg.wait_for_timeout(300)
    check('пункт «Закрепить» закрепляет чат', pg.evaluate("Chx.list.some(c=>c.pinned)"))
    # клонирование
    before = pg.evaluate("Chx.list.length")
    pg.evaluate("document.querySelector('.drw-l .drw-r .drw-dots').click()"); pg.wait_for_timeout(250)
    pg.evaluate("[...document.querySelectorAll('.pbg .pi2')].find(e=>e.textContent.includes('Клонировать')).click()"); pg.wait_for_timeout(300)
    check('«Клонировать» добавляет чат', pg.evaluate("Chx.list.length") == before + 1, (before, pg.evaluate("Chx.list.length")))
    # проекты
    pg.evaluate("Prj.create('Тестовый проект')")
    pid = pg.evaluate("Prj.list()[0].id")
    cid = pg.evaluate("Chx.list[0].id")
    pg.evaluate(f"Prj.assign('{cid}','{pid}')")
    pg.evaluate("Drw.refresh()"); pg.wait_for_timeout(200)
    pg.evaluate("[...document.querySelectorAll('.drw-a .drw-r')].find(e=>e.textContent.includes('Проекты')).click()"); pg.wait_for_timeout(300)
    pr = pg.evaluate("[...document.querySelectorAll('.drw-l .drw-r b')].map(e=>e.textContent)")
    check('список проектов показывает созданный проект', 'Тестовый проект' in pr, pr)
    pg.evaluate("[...document.querySelectorAll('.drw-l .drw-r')].find(e=>e.textContent.includes('Тестовый проект')).click()"); pg.wait_for_timeout(300)
    inproj = pg.evaluate("[...document.querySelectorAll('.drw-l .drw-r b')].map(e=>e.textContent)")
    check('в проекте виден его чат', 'Первый чат' in inproj or any('Первый' in x or 'Клон' in x for x in inproj), inproj)
    pg.screenshot(path='/tmp/claude-0/-home-claude/b7c70303-2355-534f-a00b-a398943955b4/scratchpad/drw_070_project.png')
    # тема из шторки
    pg.evaluate("[...document.querySelectorAll('.drw-f .drw-r')].find(e=>e.textContent.includes('Тема')).click()"); pg.wait_for_timeout(400)
    check('«Тема» открывает выбор из шторки', pg.evaluate("!!document.querySelector('#tl2 .sr')") and pg.evaluate("document.querySelectorAll('#tl2 .sr').length") == 3)
    pg.evaluate("document.querySelector('.sheet-bg')&&document.querySelector('.sheet-bg').remove()")
    # в настройках темы нет
    pg.evaluate("show('set')"); pg.wait_for_timeout(700)
    check('в настройках нет строки «Тема»', not pg.evaluate("!!document.querySelector('#v-set [data-theme]')"))
    check('ошибок на странице нет', not errs, errs)
    b.close()
print(f'ИТОГ: {OK} ок, {len(BAD)} провалов', BAD)
raise SystemExit(1 if BAD else 0)
