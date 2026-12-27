"""Тест 0.70.0: APEX VERIFY в живом интерфейсе (Chromium). Мок моста отдаёт заранее заданные ответы по очереди.
Проверяет: щит в композере, переключение режима, инъекцию и температуру в запросе, разбор блока <verify>,
капсулу, аудит критиком (PASS и замечания), HALT, вывод текста через textContent и сохранение поля vg.
Запуск: python3 -I docs/tests/verify.test.py (из корня репозитория). Успех: строка «ОК» в конце."""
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
 localStorage.setItem('kairema.providers.v1', JSON.stringify({c:[{id:'p1',name:'Claude',model:'claude-sonnet-4',url:'https://api.anthropic.com/v1',ok:true}],s:[]}));
 localStorage.setItem('kact','p1');
 localStorage.setItem('kairema.verify.v1', JSON.stringify({mode:'smart',critic:''}));
 window.__script = []; window.__reqs = [];
 window.KairemaBridge = {hasKey:()=>true,cancel(){},copyText:()=>true,saveKey(){},deleteKey(){},termuxStatus:()=>'{}',setOrientation(){},haptic(){},
  chat(id,prov,msgs){const P=JSON.parse(prov),M=JSON.parse(msgs);window.__reqs.push({prov:P,msgs:M});
   const t=window.__script.shift()||{text:'(сценарий кончился)'};
   setTimeout(()=>{if(t.hang)return;if(t.text)KairemaNative.chunk(id,t.text);KairemaNative.done(id,null)},10)},
  shell(){} };
}"""

def send(pg, text):
    pg.evaluate("(t)=>{Chat.cmp.setText(t);Chat.cmp.querySelector('.send').click()}", text)
    pg.wait_for_timeout(1500)

def last_answer_cap(pg):
    return pg.evaluate("""()=>{const a=[...document.querySelectorAll('.msg.a')].pop();if(!a)return null;
      const c=a.querySelector('.vcap');return {bd:a.querySelector('.bd').textContent,
        title:c?c.querySelector('.vc-title').textContent:'',
        pill:c&&c.querySelector('.vc-aud')?c.querySelector('.vc-aud').textContent:'',
        st:c?c.dataset.st:'', log:c&&c.querySelector('.vc-log')?c.querySelector('.vc-log').textContent:''}}""")

def last_req(pg):
    return pg.evaluate("()=>window.__reqs[window.__reqs.length-1]")

with sync_playwright() as p:
    b = p.chromium.launch(); ctx = b.new_context(viewport={'width': 360, 'height': 780}); ctx.add_init_script(INIT)
    pg = ctx.new_page(); errs = []
    pg.on('pageerror', lambda e: errs.append(str(e))); pg.set_default_timeout(15000)
    pg.goto('file://' + UI); pg.wait_for_timeout(5500)
    pg.evaluate("document.querySelectorAll('[data-screen=onboarding]').forEach(x=>x.remove());S.apiMsgs.length=0;show('api')")
    pg.wait_for_timeout(800)

    # 1. Щит в композере и короткое касание
    check('щит проверки есть в композере', pg.evaluate("document.querySelectorAll('.cmp .vf').length") >= 1)
    check('режим smart из хранилища: щит включён', pg.evaluate("document.querySelector('.cmp .vf').classList.contains('on')"))
    pg.evaluate("document.querySelector('.cmp .vf').click()")
    check('касание выключает проверку', pg.evaluate("JSON.parse(localStorage.getItem('kairema.verify.v1')).mode") == 'off')
    pg.evaluate("document.querySelector('.cmp .vf').click()")
    check('касание снова включает умную проверку', pg.evaluate("JSON.parse(localStorage.getItem('kairema.verify.v1')).mode") == 'smart')

    # 2. Сложный запрос: инъекция, температура 0.1, блок отделён от ответа
    pg.evaluate("window.__script=[{text:'<verify>[CONTEXT] сортировка\\n[API_TRUTH] List.sort есть\\n[EDGE_CASES] пустой список\\n[CONFIDENCE] HIGH</verify>\\n\\nГотово: sortedList()'}]")
    send(pg, 'Напиши сортировку списка на Kotlin и исправь ошибку компиляции в функции')
    r = last_req(pg)
    check('сложный запрос: протокол в системной инструкции', '[APEX VERIFICATION PROTOCOL]' in (r['prov'].get('system') or ''))
    check('сложный запрос: temp 0.1 передан', r['prov'].get('temp') == 0.1)
    check('сложный запрос: размышления ограничены (rcap)', r['prov'].get('rcap') is True)
    a = last_answer_cap(pg)
    check('ответ без блока <verify>', a['bd'] == 'Готово: sortedList()', a['bd'])
    check('капсула: проверено', a['title'].startswith('✓ Проверено за'), a['title'])
    check('лог проверки виден', '[CONTEXT]' in a['log'] and '[CONFIDENCE]' in a['log'], a['log'])

    # 3. Простой запрос: короткая инструкция, temp 0.2, без капсулы
    pg.evaluate("window.__script=[{text:'Привет! Чем помочь?'}]")
    send(pg, 'Привет')
    r = last_req(pg)
    check('простой запрос: без протокола', '[APEX VERIFICATION PROTOCOL]' not in (r['prov'].get('system') or ''))
    check('простой запрос: temp 0.2', r['prov'].get('temp') == 0.2)
    a = last_answer_cap(pg)
    check('простой ответ без капсулы', a['bd'] == 'Привет! Чем помочь?' and a['title'] == '', a)

    # 4. HALT: вопросы вместо домыслов
    pg.evaluate("window.__script=[{text:'<verify>[HALT: MISSING_CONTEXT]</verify>\\nКакой файл и какая версия?'}]")
    send(pg, 'Почини падение сервиса на проде, ошибка появилась после обновления')
    a = last_answer_cap(pg)
    check('HALT: состояние «нужны уточнения»', a['title'] == '⏸ Нужны уточнения', a['title'])
    check('HALT: вопросы в тексте', a['bd'] == 'Какой файл и какая версия?', a['bd'])

    # 5. DUAL: аудит критиком, PASS
    pg.evaluate("Verify.setMode('dual')")
    pg.evaluate("window.__script=[{text:'<verify>[CONTEXT] ок</verify>\\n\\nОтвет A'},{text:'PASS'}]")
    send(pg, 'Напиши функцию для подсчёта слов в тексте на Kotlin с обработкой ошибок ввода')
    pg.wait_for_timeout(800)
    cr = last_req(pg)
    check('аудит: критик получает temp 0 и лимит 250', cr['prov'].get('temp') == 0 and cr['prov'].get('maxtok') == 250, cr['prov'])
    check('аудит: в запросе нет ключа', 'key' not in cr['prov'] and 'apiKey' not in cr['prov'])
    check('аудит: критик с ограничением размышлений (rcap, rcrit)', cr['prov'].get('rcap') is True and cr['prov'].get('rcrit') is True)
    a = last_answer_cap(pg)
    check('аудит пройден (PASS)', a['pill'] == '✓ Аудит пройден', a['pill'])

    # 6. DUAL: замечания критика и кнопка исправления
    pg.evaluate("window.__script=[{text:'<verify>[CONTEXT] ок</verify>\\n\\nОтвет B'},{text:'- Вызов несуществующего метода String.countWords'}]")
    send(pg, 'Напиши функцию для подсчёта слов в тексте на Kotlin с обработкой ошибок ввода, второй вариант')
    pg.wait_for_timeout(800)
    a = last_answer_cap(pg)
    check('аудит нашёл замечание', a['pill'] == '! Найдено замечаний: 1', a['pill'])
    check('кнопка «Исправить автоматически» есть', pg.evaluate("[...document.querySelectorAll('.msg.a .vc-btn')].some(b=>b.textContent==='Исправить автоматически')"))

    # 7. Капсула после перезагрузки: рисуется по сохранённому vg, текст не выполняется
    pg.evaluate("""()=>{const d=msgEl({r:'a',t:'Текст',vg:{mode:'smart',cls:'complex',st:'ok',ms:600,conf:'HIGH',n:4,logs:'<img src=x onerror=window.__x=1>[CONTEXT] тест'}},0);document.body.append(d)}""")
    check('vg из истории рисует капсулу', pg.evaluate("!!document.querySelector('.vcap .vc-title')"))
    check('лог из модели не выполняется как HTML', pg.evaluate("!document.querySelector('.vc-log img') && !window.__x"))
    check('сохранение: Chx.ser и Chx.hyd держат vg', pg.evaluate("Chx.hyd(Chx.ser({r:'a',t:'x',vg:{st:'ok',ms:5}})).vg.st") == 'ok')
    pg.evaluate("document.querySelectorAll('body > .msg').forEach(x=>x.remove())")

    # 8. Таймаут критика: критик не отвечает, аудит тихо снимается, ответ остаётся целым
    pg.evaluate("Verify._cfg.criticTimeoutMs=400;Verify.setMode('dual')")
    pg.evaluate("window.__script=[{text:'<verify>[CONTEXT] ок</verify>\\n\\nОтвет C'},{hang:true}]")
    send(pg, 'Напиши функцию для подсчёта слов в тексте на Kotlin с обработкой ошибок ввода, третий вариант')
    pg.wait_for_timeout(1500)
    a = last_answer_cap(pg)
    check('таймаут критика: ответ на месте', a['bd'] == 'Ответ C', a['bd'])
    check('таймаут критика: аудит снят без ошибки', a['pill'] == '' and 'Аудит недоступен' not in a['pill'], a['pill'])
    check('таймаут критика: капсула проверки осталась', a['title'].startswith('✓ Проверено за'), a['title'])
    pg.evaluate("Verify._cfg.criticTimeoutMs=15000;Verify.setMode('off')")

    check('нет ошибок страницы', not errs, errs[:3])
    b.close()

print('ОК' if not BAD else 'FAIL: ' + ', '.join(BAD), '(' + str(OK) + ' проверок)')
