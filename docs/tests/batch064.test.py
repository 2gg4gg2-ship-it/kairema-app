"""Тест 0.65.0: длинный ответ не копируется обрезком (буфер проверяется, при сбое текст сохраняется файлом),
в настройках нет дублей строк, иконка строки «Сохранённые большие файлы» в общем стиле, кнопки ввода касаются от 48 dp.
Запуск: python3 -I docs/tests/batch064.test.py   (нужен Chromium)"""
import os, json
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
    # 1. буфер не принял длинный текст: браузерный буфер не используем, текст сохраняется файлом
    r = pg.evaluate("""(async()=>{
      const big='строка ответа. '.repeat(3000); const log={copied:0,saved:0,navCopy:0,toast:''};
      window.KairemaBridge.copyText=()=>false;
      const oldSave=Sx.save; Sx.save=(n,m,c)=>{log.saved=c.length;log.name=n};
      if(navigator.clipboard) navigator.clipboard.writeText=()=>{log.navCopy++;return Promise.resolve()};
      window.toast=(t)=>{log.toast=t};
      await Sx.copyToast(big,'Скопировано');
      Sx.save=oldSave; return {log, len:big.length} })()""")
    check('длинный текст при сбое буфера сохраняется файлом целиком', r['log']['saved'] == r['len'], r)
    check('браузерный буфер не получает обрезок', r['log']['navCopy'] == 0, r)
    check('пользователь видит, что текст сохранён файлом', 'сохранён файлом' in r['log']['toast'], r['log'])
    # 2. короткий текст при сбое буфера: прежний путь (браузерный буфер)
    r2 = pg.evaluate("""(async()=>{const log={nav:0};window.KairemaBridge.copyText=()=>false;
      if(navigator.clipboard) navigator.clipboard.writeText=()=>{log.nav++;return Promise.resolve()};
      await Sx.copy('коротко'); return log})()""")
    check('короткий текст по-прежнему идёт в браузерный буфер', r2['nav'] == 1, r2)
    # 3. настройки: дублей строк нет, иконка в общем стиле
    pg.evaluate("show('set')"); pg.wait_for_timeout(700)
    pg.evaluate("""(()=>{const v=document.querySelector('#v-set');const ab=v.querySelector('[data-go="about"]');
      for(let i=0;i<2;i++){const d=document.createElement('button');d.className='sr';d.dataset.dupe='1';d.innerHTML='<span class="si c"></span><span class="m"><b>Дубль строки</b><small>x</small></span>';(ab?ab.parentElement:v).append(d)}})()""")
    pg.wait_for_timeout(200)
    pg.evaluate("document.querySelector('#v-set').dispatchEvent(new Event('x'))")
    pg.evaluate("(()=>{if(typeof SetLayout!=='undefined'){const v=document.querySelector('#v-set');v.querySelector(':scope>.sx')&&v.querySelector(':scope>.sx').remove();SetLayout.apply(v)}})()")
    pg.wait_for_timeout(200)
    dup = pg.evaluate("[...document.querySelectorAll('#v-set [data-dupe]')].length")
    check('повторная строка удалена: остаётся одна копия из двух', dup == 1, dup)
    sz = pg.evaluate("(()=>{const e=document.querySelector('#v-set .sr .si');if(!e)return null;const s=getComputedStyle(e);return [s.width,s.borderRadius]})()")
    check('иконки строк настроек одного размера (36 dp)', sz is not None and sz[0] == '36px', sz)
    # 4. кнопки строки ввода: зона касания расширена
    pg.evaluate("show('api')"); pg.wait_for_timeout(500)
    ac = pg.evaluate("(()=>[...document.querySelectorAll('#v-api .cmp .cb')].map(e=>getComputedStyle(e,'::after').content))()")
    check('кнопки ввода имеют расширенную зону касания', ac and all(x not in ('none', 'normal') for x in ac), ac)
    check('ошибок на странице нет', not errs, errs)
    b.close()
print(f'ИТОГ: {OK} ок, {len(BAD)} провалов', BAD)
raise SystemExit(1 if BAD else 0)
