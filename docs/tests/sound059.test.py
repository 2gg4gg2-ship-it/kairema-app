"""Тест 0.60.0: звуки событий идут в нативный мост sound(t, name, level) с токеном; без моста играет Web Audio.
Запуск: python3 -I docs/tests/sound059.test.py   (нужен Chromium)"""
import os
from playwright.sync_api import sync_playwright
UI = os.path.abspath(os.path.join(os.path.dirname(__file__), '../../app/src/main/assets/ui/index.html'))
OK = 0; BAD = []
def check(n, c, i=''):
    global OK
    if c: OK += 1; print('ok  ', n)
    else: BAD.append(n); print('FAIL', n, i)
INIT = r"""if (window === window.top) {
 localStorage.setItem('ko','1'); localStorage.setItem('kna','1'); localStorage.setItem('kairema.welcome.v1','1');
 localStorage.setItem('kairema.providers.v1', JSON.stringify({c:[{id:'p1',name:'X',model:'m',url:'https://api.groq.com/openai/v1',ok:true}],s:[]}));
 localStorage.setItem('kact','p1');
 window.__snd = [];
 window.KairemaBridge = {hasKey:()=>true,cancel(){},copyText:()=>true,saveKey(){},deleteKey(){},termuxStatus:()=>'{}',setOrientation(){},agentKeep(){},agentNotify(){},chat(){},shell(){},
   sound(t,name,level){window.__snd.push([t,name,level])}, haptic(){}};
}"""
with sync_playwright() as p:
    b = p.chromium.launch(); ctx = b.new_context(viewport={'width': 360, 'height': 780}); ctx.add_init_script(INIT)
    pg = ctx.new_page(); errs = []; pg.on('pageerror', lambda e: errs.append(str(e))); pg.set_default_timeout(15000)
    pg.goto('file://' + UI); pg.wait_for_timeout(6500)
    pg.evaluate("document.querySelectorAll('[data-screen=onboarding]').forEach(x=>x.remove());show('api')"); pg.wait_for_timeout(500)
    # токен: главная страница получает его от Kotlin
    pg.evaluate("KairemaNative.tok('T0K')")
    pg.evaluate("Feel.done()"); pg.wait_for_timeout(100)
    check('ответ готов: звук уходит в мост с токеном, уровень по умолчанию «тихие» (1)', pg.evaluate("window.__snd") == [['T0K', 'done', 1]], pg.evaluate("window.__snd"))
    pg.evaluate("Feel.send()"); pg.wait_for_timeout(100)
    check('отправка: звук send', pg.evaluate("window.__snd[window.__snd.length-1]") == ['T0K', 'send', 1], pg.evaluate("window.__snd"))
    pg.evaluate("Feel.error()"); pg.wait_for_timeout(100)
    check('ошибка: звук error', pg.evaluate("window.__snd[window.__snd.length-1]") == ['T0K', 'error', 1], pg.evaluate("window.__snd"))
    # настройка «Звуки» на экране настроек: тихие (1) -> обычные (2) -> выкл (0)
    pg.evaluate("show('set')"); pg.wait_for_timeout(500)
    pg.evaluate("document.querySelector('[data-feels]').click()")  # 1 -> 2 (обычные)
    pg.evaluate("Feel.done()"); pg.wait_for_timeout(100)
    check('обычные: уровень 2 передаётся в мост', pg.evaluate("window.__snd[window.__snd.length-1]") == ['T0K', 'done', 2], pg.evaluate("window.__snd"))
    pg.evaluate("document.querySelector('[data-feels]').click()")  # 2 -> 0 (выкл)
    n = pg.evaluate("window.__snd.length")
    pg.evaluate("Feel.done()"); pg.wait_for_timeout(100)
    check('звуки выключены: в мост ничего не уходит', pg.evaluate("window.__snd.length") == n, pg.evaluate("window.__snd"))
    pg.evaluate("document.querySelector('[data-feels]').click()")  # 0 -> 1 (тихие)
    pg.evaluate("Feel.done()"); pg.wait_for_timeout(100)
    check('тихие: уровень 1 передаётся в мост', pg.evaluate("window.__snd[window.__snd.length-1]") == ['T0K', 'done', 1], pg.evaluate("window.__snd"))
    # без моста (старый Android или браузер): звук не падает
    pg.evaluate("delete window.KairemaBridge.sound")
    try:
        pg.evaluate("Feel.done()"); check('без моста звука: ошибок нет', not errs, errs)
    except Exception as e:
        check('без моста звука: ошибок нет', False, str(e)[:200])
    check('ошибок страницы нет', not errs, errs)
    b.close()
print(f'ИТОГ: {OK} ок, {len(BAD)} провалов', BAD)
raise SystemExit(1 if BAD else 0)
