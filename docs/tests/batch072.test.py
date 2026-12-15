"""Тест 0.69.0: шапка чата — [меню] [провайдер и модель] [+]; «+» открывает новый чат;
в шторке «Закладки» (вместо «Тема») открывают раздел закладок; стартовые плитки пустого чата помещаются на экран без прокрутки.
Запуск: python3 -I docs/tests/batch072.test.py   (нужен Chromium)"""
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
    pg.evaluate("show('api')"); pg.wait_for_timeout(600)
    parts = pg.evaluate("[...document.querySelectorAll('#v-api .top.tp > *')].map(e=>e.hasAttribute('data-drw')?'menu':e.hasAttribute('data-chn')?'new':e.id||e.className)")
    check('шапка: меню, провайдер, «+»', parts[:1] == ['menu'] and parts[-1:] == ['new'] and len(parts) == 3, parts)
    ys = pg.evaluate("(()=>{const a=document.querySelector('#v-api .top.tp').getBoundingClientRect();return Math.round(a.top)})()")
    check('шапка у верхнего края экрана', ys < 90, ys)
    n0 = pg.evaluate("Chx.list.length")
    pg.click('#v-api [data-chn]'); pg.wait_for_timeout(500)
    check('«+» открывает окно нового чата', pg.evaluate("!!document.querySelector('.sheet, .sheet-bg, [data-screen=newchat]') || document.body.innerText.includes('Новый чат')"))
    pg.keyboard.press('Escape'); pg.wait_for_timeout(300)
    pg.evaluate("document.querySelectorAll('.sheet-bg').forEach(x=>x.remove())")
    # стартовые плитки помещаются без прокрутки
    pg.evaluate("Chx.open(Chx.fresh()); apiView()"); pg.wait_for_timeout(500)
    fit = pg.evaluate("(()=>{const m=document.querySelector('#v-api .msgs');const w=document.querySelector('#v-api .dz-wrap');if(!w)return ['no-tiles'];const r=w.getBoundingClientRect();const c=document.querySelector('#v-api .cmp');const cr=c?c.getBoundingClientRect():{top:window.innerHeight};return [Math.round(r.bottom),Math.round(cr.top),m?m.scrollHeight-m.clientHeight:0]})()")
    check('плитки заканчиваются выше поля ввода', fit[0] != 'no-tiles' and fit[0] <= fit[1] + 2, fit)
    check('плитки не требуют прокрутки', fit[0] != 'no-tiles' and fit[2] <= 2, fit)
    # шторка: закладки вместо темы
    pg.click('#v-api [data-drw]'); pg.wait_for_timeout(450)
    labels = pg.evaluate("[...document.querySelectorAll('.drw-f .drw-r b')].map(e=>e.textContent)")
    check('в шторке «Закладки» вместо «Тема»', 'Закладки' in labels and 'Тема' not in labels, labels)
    pg.evaluate("[...document.querySelectorAll('.drw-f .drw-r')].find(e=>e.textContent.includes('Закладки')).click()"); pg.wait_for_timeout(700)
    check('«Закладки» открывают раздел закладок', pg.evaluate("!!document.querySelector('[data-screen=marks], .pg-marks, [data-page=marks]') || (document.body.innerText.includes('Закладки') && document.querySelector('.drw') === null)"))
    check('ошибок на странице нет', not errs, errs)
    b.close()
print(f'ИТОГ: {OK} ок, {len(BAD)} провалов', BAD)
raise SystemExit(1 if BAD else 0)
