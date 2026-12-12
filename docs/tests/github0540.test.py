"""Тест 0.54.0: подключение репозитория GitHub. Мост подменён: токен проверяется как у настоящего моста (Guard),
GitHub не вызывается. Проверяется: токен уходит только в Keystore (saveKey), не лежит в localStorage и не остаётся в поле,
список репозиториев, скачивание меняет папку агента (Coder.setDir), ошибка GitHub показывается пользователю.
Запуск: python3 -I docs/tests/github0540.test.py"""
import os, json
from playwright.sync_api import sync_playwright
UI = os.path.abspath(os.path.join(os.path.dirname(__file__), '../../app/src/main/assets/ui/index.html'))
OK = 0; BAD = []
def check(n, c, i=''):
    global OK
    if c: OK += 1; print('ok  ', n)
    else: BAD.append(n); print('FAIL', n, i)
TOKEN = 'ghp_TESTTOKEN_12345'
INIT = r"""
if (window === window.top) {
 localStorage.setItem('ko','1'); localStorage.setItem('kna','1'); localStorage.setItem('kairema.welcome.v1','1');
 window.__has={}; window.__calls=[]; window.__kstore={};
 const GUARD_OK=(t,id,cb)=>{ if(t!=='T0K'){KairemaNative.done(id,'отказано: запрос не из приложения');return false} return true };
 window.KairemaBridge = {hasKey(id){return !!window.__has[id]},
  saveKey(t,id,key){window.__calls.push(['saveKey',id]);window.__kstore[id]=key;window.__has[id]=true},
  deleteKey(t,id){window.__calls.push(['deleteKey',id]);delete window.__has[id];delete window.__kstore[id]},
  cancel(){}, copyText:()=>true, termuxStatus:()=>'{}', setOrientation(){}, agentKeep(){}, agentNotify(){},
  ghList(t,id){ if(!GUARD_OK(t,id))return; window.__calls.push(['ghList']);
    if(!window.__kstore['github-token']){KairemaNative.done(id,'Сначала сохраните токен GitHub.');return}
    setTimeout(()=>{KairemaNative.chunk(id,JSON.stringify([{full_name:'owner/app',private:true,default_branch:'main'},{full_name:'owner/lib',private:false,default_branch:'master'}]));KairemaNative.done(id,null)},10)},
  ghClone(t,id,repo){ if(!GUARD_OK(t,id))return; window.__calls.push(['ghClone',repo]);
    setTimeout(()=>{ if(/none/.test(repo)){KairemaNative.done(id,'Репозиторий не найден или токен его не видит (404).');return}
      KairemaNative.chunk(id,JSON.stringify({dir:'kairema-work/'+repo.split('/')[1],files:3,stopped:false}));KairemaNative.done(id,null)},10)},
 };
}"""
with sync_playwright() as p:
    b = p.chromium.launch(); ctx = b.new_context(viewport={'width': 360, 'height': 780}); ctx.add_init_script(INIT)
    pg = ctx.new_page(); errs = []
    pg.on('pageerror', lambda e: errs.append(str(e))); pg.set_default_timeout(15000)
    pg.goto('file://' + UI); pg.wait_for_timeout(5500)
    pg.evaluate("document.querySelectorAll('[data-screen=onboarding]').forEach(x=>x.remove())")
    pg.evaluate("KairemaNative.tok('T0K')")
    pg.evaluate("GitHub.panel()"); pg.wait_for_timeout(600)
    st0 = pg.evaluate("document.querySelector('.sheet [data-st]').textContent")
    check('без токена: статус «не сохранён», список пуст', 'не сохранён' in st0 and pg.evaluate("document.querySelector('.sheet [data-list]').children.length") == 0, st0)

    # сохранение токена
    pg.fill('.sheet [data-tok]', TOKEN)
    pg.click('.sheet [data-savek]'); pg.wait_for_timeout(500)
    calls = pg.evaluate("window.__calls")
    check('токен ушёл в Keystore под id github-token', ['saveKey', 'github-token'] in calls, calls)
    check('поле токена очищено после сохранения', pg.evaluate("document.querySelector('.sheet [data-tok]').value") == '')
    st1 = pg.evaluate("document.querySelector('.sheet [data-st]').textContent")
    check('статус: токен сохранён', '✓' in st1 and 'сохранён' in st1, st1)
    rows = pg.evaluate("[...document.querySelectorAll('.sheet [data-list] button')].map(b=>b.textContent)")
    check('список: два репозитория', len(rows) == 2 and 'owner/app' in rows[0] and 'приватный' in rows[0], rows)
    stored = pg.evaluate("JSON.stringify(Object.assign({}, localStorage))")
    check('токен не лежит в localStorage', TOKEN not in stored)
    check('токен не остался в DOM', TOKEN not in pg.content())

    # скачивание репозитория из списка
    pg.click('.sheet [data-list] button'); pg.wait_for_timeout(800)
    calls = pg.evaluate("window.__calls")
    check('клик по репозиторию: ghClone с owner/app', ['ghClone', 'owner/app'] in calls, calls)
    dir_ = pg.evaluate("Coder.cfg.dir"); env_ = pg.evaluate("Coder.cfg.env")
    check('папка агента стала kairema-work/app в песочнице', dir_ == 'kairema-work/app' and env_ == 'sandbox', (dir_, env_))
    check('окно закрылось после скачивания', pg.evaluate("!document.querySelector('.sheet')"))
    check('сообщение: скачано файлов и путь папки', 'Скачано файлов: 3' in pg.evaluate("document.querySelector('#toast').textContent"), pg.evaluate("document.querySelector('#toast').textContent"))

    # ошибка GitHub показывается
    pg.evaluate("GitHub.panel()"); pg.wait_for_timeout(500)
    pg.fill('.sheet [data-repo]', 'bad/none'); pg.click('.sheet [data-clone]'); pg.wait_for_timeout(500)
    toast = pg.evaluate("document.querySelector('#toast').textContent")
    check('ошибка GitHub видна пользователю', '404' in toast or 'не найден' in toast, toast)
    check('после ошибки кнопка снова доступна', pg.evaluate("!document.querySelector('.sheet [data-clone]').disabled"))
    pg.click('.sheet [data-ok]'); pg.wait_for_timeout(300)

    # удаление токена
    pg.evaluate("GitHub.panel()"); pg.wait_for_timeout(500)
    pg.click('.sheet [data-delk]'); pg.wait_for_timeout(300)
    check('удаление: deleteKey вызван, статус «не сохранён»', ['deleteKey', 'github-token'] in pg.evaluate("window.__calls") and 'не сохранён' in pg.evaluate("document.querySelector('.sheet [data-st]').textContent"))
    check('страница без ошибок', not errs, errs)
    b.close()
print('ИТОГ: %d ок, %d провалов' % (OK, len(BAD)))
if BAD: print('провалы:', BAD); raise SystemExit(1)
