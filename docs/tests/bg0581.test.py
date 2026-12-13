"""Тест 0.58.1: фон. Куски потока от Kotlin склеиваются: текст приходит пачками (120 мс на экране, 1,5 с в фоне),
управляющие куски (\\u0001–\\u0005) идут сразу и по порядку, done и life(true) отдают накопленное.
Таймер шкалы контекста останавливается в фоне (app:life).
Запуск: python3 -I docs/tests/bg0581.test.py"""
import os, json
from playwright.sync_api import sync_playwright
UI = os.path.abspath(os.path.join(os.path.dirname(__file__), '../../app/src/main/assets/ui/index.html'))
OK = 0; BAD = []
def check(n, c, i=''):
    global OK
    if c: OK += 1; print('ok  ', n)
    else: BAD.append(n); print('FAIL', n, i)
INIT = r"""
if (window === window.top) {
 localStorage.setItem('ko','1'); localStorage.setItem('kna','1'); localStorage.setItem('kairema.welcome.v1','1');
 localStorage.setItem('kairema.providers.v1', JSON.stringify({c:[{id:'p1',name:'X',model:'m',url:'https://api.groq.com/openai/v1',ok:true}],s:[]}));
 localStorage.setItem('kact','p1');
 window.KairemaBridge = {hasKey:()=>true,cancel(){},copyText:()=>true,saveKey(){},deleteKey(){},termuxStatus:()=>'{}',setOrientation(){},agentKeep(){},agentNotify(){},
  chat(){}, shell(){}};
}"""
with sync_playwright() as p:
    b = p.chromium.launch(); ctx = b.new_context(viewport={'width': 360, 'height': 780}); ctx.add_init_script(INIT)
    pg = ctx.new_page(); errs = []
    pg.on('pageerror', lambda e: errs.append(str(e))); pg.set_default_timeout(15000)
    pg.goto('file://' + UI); pg.wait_for_timeout(3000)

    # Заводим запрос без моста: подменяем отправку, чтобы управлять кусками вручную
    pg.evaluate("""(()=>{window.__got=[];window.__res=null;
      const h=Native.run('chat',['{}','[]'],t=>window.__got.push(t));window.__id=h.id;h.then(()=>{window.__res='ok'},e=>{window.__res='err:'+e.message})})()""")

    # 1. Простой текст: 300 кусков подряд, в одной задаче
    pg.evaluate("for(let i=0;i<300;i++)KairemaNative.chunk(window.__id,'ab')")
    calls_burst = pg.evaluate("window.__got.length")
    check('300 кусков текста в одной задаче отдаются меньше чем десятком вызовов', calls_burst == 0, calls_burst)
    pg.wait_for_timeout(200)
    calls_after = pg.evaluate("window.__got.length")
    check('через 200 мс на экране пачка пришла (1 вызов)', calls_after == 1, calls_after)
    check('текст пачки совпадает с отправленным (600 знаков)', pg.evaluate("window.__got.join('')") == 'ab' * 300)
    pg.evaluate("KairemaNative.done(window.__id,null)")
    pg.wait_for_timeout(50)
    check('done: ответ завершён', pg.evaluate("window.__res") == 'ok', pg.evaluate("window.__res"))

    # 2. Порядок управляющих кусков: текст, мысль, текст, вызовы, текст
    pg.evaluate("""(()=>{window.__got=[];window.__res=null;
      const h=Native.run('chat',['{}','[]'],t=>window.__got.push(t));window.__id=h.id;h.then(()=>{window.__res='ok'})})()""")
    pg.evaluate("""(()=>{const id=window.__id;KairemaNative.chunk(id,'x');KairemaNative.chunk(id,'\\u0001мысль');KairemaNative.chunk(id,'y');KairemaNative.chunk(id,'\\u0004[]');KairemaNative.chunk(id,'z');KairemaNative.done(id,null)})()""")
    got = pg.evaluate("window.__got")
    check('управляющие куски идут сразу и по порядку', got == ['x', '\u0001мысль', 'y', '\u0004[]', 'z'], got)

    # 3. Фон: при life(false) ничего не отдаётся, при возврате всё отдаётся сразу
    pg.evaluate("""(()=>{window.__got=[];window.__res=null;
      const h=Native.run('chat',['{}','[]'],t=>window.__got.push(t));window.__id=h.id;h.then(()=>{window.__res='ok'});KairemaNative.life(false)})()""")
    pg.evaluate("for(let i=0;i<50;i++)KairemaNative.chunk(window.__id,'фон ')")
    pg.wait_for_timeout(300)
    check('в фоне пачки не отдаются (накапливаются)', pg.evaluate("window.__got.length") == 0, pg.evaluate("window.__got.length"))
    pg.evaluate("KairemaNative.life(true)")
    check('возврат на экран: накопленное отдано сразу одним вызовом', pg.evaluate("window.__got.length") == 1 and pg.evaluate("window.__got.join('')") == 'фон '*50)
    pg.evaluate("KairemaNative.done(window.__id,null)")

    # 4. Фон и таймер: пачка в фоне приходит не раньше 1,5 с
    pg.evaluate("""(()=>{window.__got=[];const h=Native.run('chat',['{}','[]'],t=>window.__got.push(t));window.__id=h.id;KairemaNative.life(false)})()""")
    pg.evaluate("KairemaNative.chunk(window.__id,'п')")
    pg.wait_for_timeout(400)
    check('в фоне через 400 мс ещё ничего не отдано', pg.evaluate("window.__got.length") == 0)
    pg.wait_for_timeout(1500)
    check('в фоне через ~2 с пачка отдана', pg.evaluate("window.__got.join('')") == 'п')
    pg.evaluate("KairemaNative.life(true);KairemaNative.done(window.__id,null)")

    # 5. Ошибка при конце ответа: накопленный текст уходит до ошибки
    pg.evaluate("""(()=>{window.__got=[];window.__res=null;const h=Native.run('chat',['{}','[]'],t=>window.__got.push(t));window.__id=h.id;h.catch(e=>{window.__res='err:'+e.message})})()""")
    pg.evaluate("KairemaNative.chunk(window.__id,'частично');KairemaNative.done(window.__id,'нет сети')")
    pg.wait_for_timeout(50)
    check('при ошибке накопленный текст отдан, затем ошибка', pg.evaluate("window.__got.join('')") == 'частично' and pg.evaluate("window.__res") == 'err:нет сети', (pg.evaluate("window.__got"), pg.evaluate("window.__res")))

    check('ошибок страницы нет', not errs, errs)
    print('ИТОГ: %d ок, %d провалов' % (OK, len(BAD)), BAD)
    b.close()
