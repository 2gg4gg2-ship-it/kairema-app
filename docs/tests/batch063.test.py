"""Тест 0.63.0: картинки для моделей без зрения. Помощник выбирается сам: сначала провайдер, чья модель видит картинки,
иначе лучшая зрячая модель из списка провайдера (без смены выбранной модели). Пока картинку описывают, строка ввода
показывает «Стоп», и «Стоп» действительно прерывает описание (prepare возвращает false).
Запуск: python3 -I docs/tests/batch063.test.py   (нужен Chromium)"""
import os, time
from playwright.sync_api import sync_playwright
UI = os.path.abspath(os.path.join(os.path.dirname(__file__), '../../app/src/main/assets/ui/index.html'))
OK = 0; BAD = []
def check(n, c, i=''):
    global OK
    if c: OK += 1; print('ok  ', n)
    else: BAD.append(n); print('FAIL', n, i)
INIT = r"""if (window === window.top) {
 localStorage.setItem('ko','1'); localStorage.setItem('kna','1'); localStorage.setItem('kairema.welcome.v1','1'); localStorage.setItem('kairema.coder.seen','1');
 localStorage.setItem('kairema.providers.v1', JSON.stringify({c:[
   {id:'d',name:'DeepSeek',model:'deepseek-chat',url:'https://api.deepseek.com/v1',ok:true},
   {id:'g',name:'Gemini',model:'gemini-2.5-flash',url:'https://generativelanguage.googleapis.com/v1beta/openai',ok:true}],s:[]}));
 localStorage.setItem('kact','d');
 window.__hang=false;
 window.KairemaBridge = {hasKey:()=>true,cancel(id){setTimeout(()=>KairemaNative.done(id,'Canceled'),5)},copyText:()=>true,saveKey(){},deleteKey(){},termuxStatus:()=>'{}',
  setOrientation(){},agentKeep(){},agentNotify(){},shell(){},
  chat(id,prov,msgs){const P=JSON.parse(prov);if(P.id==='g'&&window.__hang)return;
   setTimeout(()=>{KairemaNative.chunk(id,'Описание: надпись «Привет».');KairemaNative.done(id,null)},5)},
  httpReq(id){setTimeout(()=>{KairemaNative.done(id,null)},5)}};
}"""
IMG = [{'k':'image','name':'shot.png','mime':'image/png','data':'iVBORw0KGgo='}]
with sync_playwright() as p:
    b = p.chromium.launch(); ctx = b.new_context(viewport={'width': 360, 'height': 780}); ctx.add_init_script(INIT)
    pg = ctx.new_page(); errs = []; pg.on('pageerror', lambda e: errs.append(str(e))); pg.set_default_timeout(15000)
    pg.goto('file://' + UI); pg.wait_for_timeout(6500)
    pg.evaluate("document.querySelectorAll('[data-screen=onboarding]').forEach(x=>x.remove());show('api')"); pg.wait_for_timeout(400)
    # 1. текущая модель видит картинки: помощник — она сама
    h = pg.evaluate("(()=>{const h=Vision.helper();return h&&h.id+'/'+h.model})()")
    check('помощник: провайдер с видящей моделью (Gemini)', h == 'g/gemini-2.5-flash', h)
    # 2. нет видящей текущей модели, но список провайдера сообщил зрячую модель
    h = pg.evaluate("""(()=>{S.providers=[{id:'x',name:'Router',model:'deepseek-chat',url:'https://router.example.com/v1',ok:true}];
      Caps.learn('x',[{id:'deepseek-chat'},{id:'qwen2.5-vl-72b'},{id:'gpt-4o',vis:true}]);const h=Vision.helper();return h&&h.model})()""")
    check('помощник: лучшая зрячая модель из списка (gpt-4o), выбранная модель не меняется', h == 'gpt-4o', h)
    cur = pg.evaluate("S.providers[0].model")
    check('текущая модель пользователя не изменилась', cur == 'deepseek-chat', cur)
    # 3. «Стоп» во время описания прерывает его
    pg.evaluate("""(()=>{S.providers=[{id:'d',name:'DeepSeek',model:'deepseek-chat',url:'https://api.deepseek.com/v1',ok:true},{id:'g',name:'Gemini',model:'gemini-2.5-flash',url:'https://generativelanguage.googleapis.com/v1beta/openai',ok:true}];
      window.__hang=true;window.__m1=[{r:'u',t:'что тут?',parts:%s}];window.__pr=Vision.prepare(window.__m1,S.providers[0]).then(v=>{window.__res=v});})()""" % __import__('json').dumps(IMG))
    pg.wait_for_timeout(400)
    st = pg.evaluate("(()=>{const s=document.querySelector('.send');return {gen:!!window.GEN,label:s&&s.getAttribute('aria-label')}})()")
    check('во время описания строка ввода показывает «Остановить»', st['gen'] and st['label'] == 'Остановить', st)
    pg.evaluate("window.GEN.stop()"); pg.wait_for_timeout(500)
    res = pg.evaluate("window.__res")
    check('после «Стоп» описание прервано (prepare вернул false)', res is False, res)
    check('после «Стоп» картинка не получила описания', pg.evaluate("!window.__m1[0].parts[0].desc"))
    # 4. без остановки описание приходит и «Стоп» гаснет
    pg.evaluate("window.__hang=false;window.GEN=null;window.__res=undefined;const m=[{r:'u',t:'q',parts:%s}];window.__m=m;Vision.prepare(m,S.providers[0]).then(v=>{window.__res=v})" % __import__('json').dumps(IMG))
    pg.wait_for_timeout(700)
    res = pg.evaluate("[window.__res, window.__m[0].parts[0].desc, !!window.GEN]")
    check('без «Стоп» описание записано и кнопка возвращается к «Отправить»', res[0] is True and 'Привет' in (res[1] or '') and res[2] is False, res)
    check('ошибок на странице нет', not errs, errs)
    b.close()
print(f'ИТОГ: {OK} ок, {len(BAD)} провалов', BAD)
raise SystemExit(1 if BAD else 0)
