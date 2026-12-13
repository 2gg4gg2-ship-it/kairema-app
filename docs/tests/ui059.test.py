"""Тест 0.59.0: кнопка агента `>_` не вылетает наверх (класс .pop — это меню), тост и кнопка прокрутки не перекрывают строку агента.
Запуск: python3 -I docs/tests/ui059.test.py   (нужен Chromium)"""
import os
from playwright.sync_api import sync_playwright
UI = os.path.abspath(os.path.join(os.path.dirname(__file__), '../../app/src/main/assets/ui/index.html'))
OK = 0; BAD = []
def check(n, c, i=''):
    global OK
    if c: OK += 1; print('ok  ', n)
    else: BAD.append(n); print('FAIL', n, i)
INIT = r"""if (window === window.top) {
 localStorage.setItem('ko','1'); localStorage.setItem('kna','1'); localStorage.setItem('kairema.welcome.v1','1'); localStorage.setItem('kairema.coder.seen','1');
 localStorage.setItem('kairema.providers.v1', JSON.stringify({c:[{id:'p1',name:'X',model:'m',url:'https://api.groq.com/openai/v1',ok:true}],s:[]}));
 localStorage.setItem('kact','p1');
 window.KairemaBridge = {hasKey:()=>true,cancel(){},copyText:()=>true,saveKey(){},deleteKey(){},termuxStatus:()=>'{}',setOrientation(){},agentKeep(){},agentNotify(){},chat(){},shell(){}};
}"""
with sync_playwright() as p:
    b = p.chromium.launch(); ctx = b.new_context(viewport={'width': 360, 'height': 780}); ctx.add_init_script(INIT)
    pg = ctx.new_page(); errs = []; pg.on('pageerror', lambda e: errs.append(str(e))); pg.set_default_timeout(15000)
    pg.goto('file://' + UI); pg.wait_for_timeout(6500)
    pg.evaluate("document.querySelectorAll('[data-screen=onboarding]').forEach(x=>x.remove());show('api')"); pg.wait_for_timeout(700)
    # 1. кнопка агента: включение и выключение не создаёт копий и не получает класс меню
    for i in range(3):
        pg.locator('[data-coder]').first.click(); pg.wait_for_timeout(120)
    check('кнопка агента одна после трёх нажатий', pg.locator('[data-coder]').count() == 1, pg.locator('[data-coder]').count())
    check('кнопка агента внутри композера (.cmp), а не сверху', pg.evaluate("!!document.querySelector('[data-coder]').closest('.cmp')"))
    check('кнопка агента не получает класс меню .pop', not pg.evaluate("document.querySelector('[data-coder]').classList.contains('pop')"))
    size = pg.evaluate("(()=>{const e=document.querySelector('[data-coder]');return [e.offsetWidth,e.offsetHeight,Math.round(e.getBoundingClientRect().top)]})()")
    check('кнопка агента 40×40 и стоит у нижней панели, а не в шапке', size[0] == 40 and size[1] == 40 and size[2] > 500, size)
    # 2. строка агента включена: тост и кнопка прокрутки выше неё
    pg.evaluate("Coder.cfg.on=1;Coder.toggle(1)"); pg.wait_for_timeout(500)
    pg.evaluate("(()=>{const box=document.querySelector('#v-api .msgs');box.innerHTML='';for(let i=0;i<8;i++)box.append(msgEl({r:i%2?'a':'u',t:'Абзац '+i+' для прокрутки.',ag:[]},0))})()")
    pg.evaluate("toast('Поиск в интернете включён')"); pg.wait_for_timeout(300)
    pg.evaluate("document.querySelectorAll('.scl button').forEach(x=>x.classList.add('on'))"); pg.wait_for_timeout(300)
    r = pg.evaluate("""(()=>{const q=s=>{const e=document.querySelector(s);return e?e.getBoundingClientRect():null};
      const t=q('.toast'), s=q('#v-api .scl'), c=q('#v-api .cdb');return {toastBottom:t&&t.bottom, sclBottom:s&&s.bottom, stripTop:c&&c.top}})()""")
    check('строка агента есть', r['stripTop'] is not None, r)
    check('тост не перекрывает строку агента', r['toastBottom'] is not None and r['toastBottom'] <= r['stripTop'], r)
    check('кнопка прокрутки не перекрывает строку агента', r['sclBottom'] is not None and r['sclBottom'] <= r['stripTop'], r)
    # 3. строка агента выключена: отступ уходит
    pg.evaluate("Coder.toggle(0)"); pg.wait_for_timeout(500)
    check('без строки агента кнопка прокрутки опускается обратно', pg.evaluate("!document.querySelector('#v-api .cdb')") and pg.evaluate("document.querySelector('.scl').style.bottom") != '')
    check('ошибок на странице нет', not errs, errs)
    b.close()
print(f'ИТОГ: {OK} ок, {len(BAD)} провалов', BAD)
raise SystemExit(1 if BAD else 0)
