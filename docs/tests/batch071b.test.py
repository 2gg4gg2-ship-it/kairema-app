"""Тест 0.68.1 (форк): «Выключить» приглушена при выключенной сессии, «Запустить» акцентная; иконка агента не `>_`;
полоска агента — козырёк шириной с поле ввода, высотой 30 px, касание 48 px.
Запуск: python3 -I docs/tests/batch071b.test.py   (нужен Chromium)"""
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
    # 1. терминал, сессия выключена
    pg.evaluate("show('term')"); pg.wait_for_timeout(700)
    st = pg.evaluate("(()=>{const ses=document.querySelector('.ses');const off=ses.querySelector('[data-a=off]');const on=ses.querySelector('[data-a=on]');const cs=e=>getComputedStyle(e);return {mark:ses.dataset.mark,offDis:off.disabled,offOp:cs(off).opacity,offBorder:cs(off).borderTopColor,onDis:on.disabled,onOp:cs(on).opacity,onBorder:cs(on).borderTopColor,onBg:cs(on).backgroundColor,red:cs(document.documentElement).getPropertyValue('--r')}})()")
    check('сессия выключена, «Выключить» недоступна', st['mark'] == 'off' and st['offDis'], st)
    check('«Выключить» приглушена (opacity < 0.6)', float(st['offOp']) < 0.6, st['offOp'])
    check('«Выключить» не красная при выключенной сессии', st['offBorder'] != st['onBorder'] or 'rgb(229' not in st['offBorder'], st['offBorder'])
    check('«Запустить» не приглушена', float(st['onOp']) >= 0.99 and not st['onDis'], st['onOp'])
    # 2. иконка агента в строке ввода
    pg.evaluate("show('api')"); pg.wait_for_timeout(500)
    html = pg.evaluate("(()=>{const e=document.querySelector('#v-api [data-coder]');return e?e.outerHTML:''})()")
    check('кнопка агента есть', 'data-coder' in html, html[:80])
    check('у кнопки агента нет значка терминала >_', 'M5 7l5 5' not in html and 'M5 8l4 4' not in html, html[:200])
    check('у кнопки агента значок робота', 'M12 3v3' in html, html[:200])
    # 3. полоска агента
    pg.evaluate("(()=>{const b=document.querySelector('#v-api [data-coder]');b.click()})()"); pg.wait_for_timeout(700)
    g = pg.evaluate("(()=>{const x=document.querySelector('#v-api .cdb');const c=document.querySelector('#v-api .cmp');if(!x||!c)return null;const a=x.getBoundingClientRect(),m=c.getBoundingClientRect();return {xl:a.left,xr:a.right,xh:a.height,xb:a.bottom,cl:m.left,cr:m.right,ct:m.top,after:getComputedStyle(x,'::after').top}})()")
    check('полоска агента есть', g is not None, g)
    if g:
        check('полоска той же ширины, что поле ввода (без отступов по бокам)', abs(g['xl'] - g['cl']) < 1.5 and abs(g['xr'] - g['cr']) < 1.5, g)
        check('полоска компактная: высота 28–32 px', 28 <= g['xh'] <= 32, g['xh'])
        check('полоска пристыкована к верху поля ввода', abs(g['xb'] - g['ct']) < 1.5, g)
        check('область касания полоски 48 px (::after -18 px)', g['after'] == '-18px', g['after'])
    check('ошибок на странице нет', not errs, errs)
    b.close()
print(f'ИТОГ: {OK} ок, {len(BAD)} провалов', BAD)
raise SystemExit(1 if BAD else 0)
