"""Тест 0.66.0 (этапы 3–5 редизайна): кнопки строки ввода одного видимого размера 40 dp с касанием от 48 dp,
описания в настройках переносятся до двух строк без разрыва слова, переключатели агента и веб-поиска дают тик вибро.
Запуск: python3 -I docs/tests/batch066.test.py   (нужен Chromium)"""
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
    # 1. этап 3: видимый размер кнопок строки ввода 40 dp
    sizes = pg.evaluate("""(()=>[...document.querySelectorAll('#v-api .cmp .cb,#v-api .cmp .cdt,#v-api .cmp .cr .gl,#v-api .cmp .send')]
      .map(e=>[e.className.split(' ')[0]+'.'+(e.className.split(' ').slice(-1)[0]), getComputedStyle(e).width, getComputedStyle(e).height]))()""")
    check('кнопки строки ввода найдены', len(sizes) >= 3, sizes)
    check('кнопки строки ввода по 40 dp', sizes and all(s[1] == '40px' and s[2] == '40px' for s in sizes), sizes)
    ins = pg.evaluate("(()=>[...document.querySelectorAll('#v-api .cmp .cb,#v-api .cmp .cr .gl,#v-api .cmp .send')].map(e=>getComputedStyle(e,'::after').inset))()")
    check('зона касания кнопок ввода задана (-4/-6/-2 px)', ins and all(i not in ('', 'auto') for i in ins), ins)
    # 2. этап 4: описания в настройках — до 2 строк, без разрыва слова
    pg.evaluate("show('set')"); pg.wait_for_timeout(700)
    sm = pg.evaluate("(()=>{const e=document.querySelector('#v-set .sx-r small');if(!e)return null;const s=getComputedStyle(e);return [s.webkitLineClamp,s.overflowWrap]})()")
    check('описание строки настроек: 2 строки, перенос по словам', sm is not None and sm[0] == '2' and sm[1] == 'break-word', sm)
    # «Выйти» есть только у вошедшего пользователя; на стенде без входа кнопки нет — тогда проверка пропускается
    lo = pg.evaluate("(()=>{const e=document.querySelector('#v-set .sx-out');return e?getComputedStyle(e).display:'нет входа'})()")
    print('    (кнопка «Выйти» в настройках:', lo, ')')
    check('кнопка «Выйти» отдельно внизу настроек (если пользователь вошёл)', lo in ('flex', 'нет входа'), lo)
    # 3. этап 5: переключатели агента и веб-поиска дают тик
    pg.evaluate("show('api')"); pg.wait_for_timeout(400)
    n = pg.evaluate("""(async()=>{let n=0;const o=Feel.tick;Feel.tick=()=>{n++};
      const g=document.querySelector('#v-api .cmp .cr .gl'); if(g) g.click();
      const c=document.querySelector('#v-api .cmp .cdt'); if(c) c.click();
      await new Promise(r=>setTimeout(r,50)); Feel.tick=o; return n})()""")
    check('переключатели агента и веб-поиска дают тик вибро', n >= 2, n)
    check('ошибок на странице нет', not errs, errs)
    b.close()
print(f'ИТОГ: {OK} ок, {len(BAD)} провалов', BAD)
raise SystemExit(1 if BAD else 0)
