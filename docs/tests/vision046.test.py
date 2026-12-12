"""Тест 0.49.0: картинки для моделей без зрения и архивы в режиме агента. Настоящая страница (Playwright), мост подменён:
модели отвечают заготовками, а все запросы записываются. Проверяем: DeepSeek не получает image_url; картинку описывает
помощник (Gemini); описание уходит в запрос основной модели; архив в папке агента идёт через агента.
Запуск: python3 -I docs/tests/vision046.test.py   (из корня репозитория). Итог: «ИТОГ: N ок, 0 провалов»."""
import os, json
from playwright.sync_api import sync_playwright

UI = os.path.abspath(os.path.join(os.path.dirname(__file__), '../../app/src/main/assets/ui/index.html'))
OK = 0
BAD = []


def check(name, cond, info=''):
    global OK
    if cond:
        OK += 1
        print('ok  ', name)
    else:
        BAD.append(name)
        print('FAIL', name, info)


INIT = r"""
if (window === window.top) {
 localStorage.setItem('ko','1'); localStorage.setItem('kna','1'); localStorage.setItem('kairema.welcome.v1','1');
 localStorage.setItem('kairema.providers.v1', JSON.stringify({c:[
   {id:'d',name:'DeepSeek',model:'deepseek-chat',url:'https://api.deepseek.com/v1',ok:true},
   {id:'g',name:'Gemini',model:'gemini-2.5-flash',url:'https://generativelanguage.googleapis.com/v1beta/openai',ok:true}],s:[]}));
 localStorage.setItem('kact','d');
 window.__reqs=[];
 window.KairemaBridge = {hasKey:()=>true,cancel(){},copyText:()=>true,saveKey(){},deleteKey(){},termuxStatus:()=>'{}',
  setOrientation(){},agentKeep(){},agentNotify(){},
  chat(id,prov,msgs){
   const P=JSON.parse(prov),M=JSON.parse(msgs);
   window.__reqs.push({prov:P,msgs:M});
   const t = P.id==='g' ? 'Таблица: две строки, ошибка 404' : 'Ответ модели';
   setTimeout(()=>{KairemaNative.chunk(id,t);KairemaNative.done(id,null)},5);
  },
  shell(id,cmd,to){setTimeout(()=>{KairemaNative.chunk(id,'');KairemaNative.done(id,null)},5)},
  httpReq(id,opts){setTimeout(()=>{KairemaNative.chunk(id,JSON.stringify({status:404,ctype:'text/html',session:'',body:'',cut:false}));KairemaNative.done(id,null)},5)}
 };
}"""

with sync_playwright() as p:
    b = p.chromium.launch()
    ctx = b.new_context(viewport={'width': 360, 'height': 780})
    ctx.add_init_script(INIT)
    pg = ctx.new_page()
    errs = []
    pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.set_default_timeout(20000)
    pg.goto('file://' + UI)
    pg.wait_for_timeout(5000)
    pg.evaluate("document.querySelectorAll('[data-screen=onboarding]').forEach(x=>x.remove());S.apiMsgs.length=0")

    # 1. Кто видит картинки
    caps = pg.evaluate("""(()=>({ds:Caps.vision(actProv()), gem:Caps.vision({id:'g',url:'https://generativelanguage.googleapis.com/v1beta/openai',model:'gemini-2.5-flash'}), sees:Vision.sees(actProv())}))()""")
    check('DeepSeek: Caps.vision = false', caps['ds'] is False, caps)
    check('DeepSeek: Vision.sees = false', caps['sees'] is False, caps)
    check('Gemini видит', caps['gem'] is True, caps)

    # 2. Картинка для DeepSeek: помощник (Gemini) описывает, основная модель получает текст без image_url
    pg.evaluate("window.__reqs=[]")
    pg.evaluate("""(async()=>{
      const box=document.createElement('div');document.body.append(box);
      const m={r:'u',q:'что на фото?',t:'что на фото?',parts:[{k:'image',name:'shot.jpg',mime:'image/jpeg',data:'QUJD'}]};
      S.apiMsgs.push(m);
      await respond(S.apiMsgs,box,'t');
    })()""")
    reqs = pg.evaluate("window.__reqs")
    helper = [r for r in reqs if r['prov']['id'] == 'g']
    main = [r for r in reqs if r['prov']['id'] == 'd']
    check('помощник (Gemini) вызван один раз', len(helper) == 1, [r['prov']['id'] for r in reqs])
    if helper:
        hm = json.dumps(helper[0]['msgs'], ensure_ascii=False)
        check('помощнику отдана сама картинка (image_url)', 'image_url' in hm and 'data:image/jpeg;base64,QUJD' in hm)
    if main:
        mm = json.dumps(main[-1]['msgs'], ensure_ascii=False)
        check('основной модели картинка не уходит (нет image_url)', 'image_url' not in mm, mm[:300])
        check('основная модель получает описание помощника', 'Таблица: две строки, ошибка 404' in mm)
        check('в описании сказано, что его сделала другая модель', 'Описание сделала другая модель' in mm)
    else:
        check('основной запрос ушёл DeepSeek', False, [r['prov']['id'] for r in reqs])

    # 3. Повтор того же сообщения не вызывает помощника снова (описание сохранено в части)
    pg.evaluate("window.__reqs=[]")
    pg.evaluate("""(async()=>{const box=document.createElement('div');document.body.append(box);
      S.apiMsgs.push({r:'u',q:'а что там мелким шрифтом?',t:'а что там мелким шрифтом?'});await respond(S.apiMsgs,box,'t');})()""")
    reqs2 = pg.evaluate("window.__reqs")
    check('повторно помощника не зовём', not [r for r in reqs2 if r['prov']['id'] == 'g'], [r['prov']['id'] for r in reqs2])

    # 4. Архив, распакованный в папку агента: readFiles отмечает его, respond отправляет агенту
    pg.evaluate("S.apiMsgs.length=0;window.__reqs=[]")
    agent_part = pg.evaluate("""(async()=>{
      const f=new File(['АРХИВ «p.zip». Ниже список файлов.\\nПАПКА АГЕНТА: «kairema-work/p». Архив распакован.\\n- src/Main.kt (1 КБ)'],'p.zip',{type:'text/plain'});
      const parts=await readFiles([f],false);
      return parts[0]||null})()""")
    check('архив в папке агента: часть помечена agent', agent_part is not None and agent_part.get('agent') == 'kairema-work/p', agent_part)
    pg.evaluate("""(async()=>{const box=document.createElement('div');document.body.append(box);
      S.apiMsgs.push({r:'u',q:'что в архиве?',t:'что в архиве?',parts:[{k:'text',name:'p.zip',text:'x',agent:'kairema-work/p'}]});
      await respond(S.apiMsgs,box,'t');})()""")
    ar = pg.evaluate("window.__reqs")
    agent_req = [r for r in ar if 'РЕЖИМ АГЕНТА' in (r['prov'].get('system') or '')]
    check('архив идёт через агента (системный запрос агента)', len(agent_req) >= 1, [r['prov'].get('system', '')[:60] for r in ar])

    # 5. Обычный чат без архива не уходит агенту
    pg.evaluate("S.apiMsgs.length=0;window.__reqs=[]")
    pg.evaluate("""(async()=>{const box=document.createElement('div');document.body.append(box);
      S.apiMsgs.push({r:'u',q:'привет',t:'привет'});await respond(S.apiMsgs,box,'t');})()""")
    cr = pg.evaluate("window.__reqs")
    check('обычный чат: агент не включается', not [r for r in cr if 'РЕЖИМ АГЕНТА' in (r['prov'].get('system') or '')])

    check('ошибок страницы нет', not errs, errs[:3])
    b.close()

print('ИТОГ: %d ок, %d провалов' % (OK, len(BAD)), BAD)
