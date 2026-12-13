"""Тест 0.51.0: архив в режиме Termux. Настоящая bash работает дважды: как песочница приложения (свой $HOME)
и как Termux (отдельный $HOME). Модель идёт по сценарию. Проверяется: переключатель «Архив: песочница / Termux»
(по умолчанию песочница), копия проекта в $HOME/kairema-work/<имя>, корень агента = копия, служебные папки не копируются,
занятое имя не перезаписывается (суффикс -2), повтор хода продолжает в копии, откат Termux (податливый путь), откат на песочницу
с причиной (Termux недоступен, нет записи, симлинк ведёт наружу, проект больше 12 МБ), команды вне папки проекта спрашиваются, «Стоп» во время копии отменяет её (0.51.1).
Запуск: python3 -I docs/tests/zip051.test.py  (нужны Chromium, bash, git для контрольных точек)"""
import os, json, subprocess, tempfile, shutil, hashlib
from playwright.sync_api import sync_playwright
UI = os.path.abspath(os.path.join(os.path.dirname(__file__), '../../app/src/main/assets/ui/index.html'))
OK = 0; BAD = []
def check(n, c, i=''):
    global OK
    if c: OK += 1; print('ok  ', n)
    else: BAD.append(n); print('FAIL', n, i)
WORK = tempfile.mkdtemp(prefix='zip051_')
SB = os.path.join(WORK, 'data/user/0/com.kairema.app/files/work')   # как filesDir/work приложения
TH = os.path.join(WORK, 'data/data/com.termux/files/home')          # $HOME в Termux, как в Android
TX = {'up': True, 'home': TH}
CALLS = []
def mkf(p, data):
    os.makedirs(os.path.dirname(p), exist_ok=True)
    with open(p, 'wb') as f: f.write(data)
def make_project(name, big=False):
    base = os.path.join(SB, 'kairema-work', name)
    mkf(base + '/src/Main.kt', b'fun main() = println("hi")\n')
    mkf(base + '/README.md', b'# readme\n')
    mkf(base + '/run.sh', b'#!/bin/sh\necho run\n')
    mkf(base + '/node_modules/x.js', b'x')
    mkf(base + '/.git/HEAD', b'ref')
    mkf(base + '/empty.txt', b'')
    mkf(base + '/big.bin', bytes(range(256)) * 800)   # 204800 байт: несколько кусков base64
    if big: mkf(base + '/huge.bin', b'\0' * (12 * 1024 * 1024 + 512 * 1024))
    return base
def host_bash(kind, cmd):
    CALLS.append({'b': kind, 'cmd': cmd})  # kind: 'shell' = песочница, 'termux' = Termux
    if kind == 'termux':
        if not TX['up']:
            return json.dumps({'err': 'Termux не установлен'})
        home = TX['home']
    else:
        home = SB
    os.makedirs(home, exist_ok=True)
    env = dict(os.environ, HOME=home)
    # Команда идёт через stdin, как в Termux (RUN_COMMAND_STDIN): аргумент командной строки не ограничивает её длину.
    p = subprocess.run(['bash'], input=cmd, cwd=home, env=env, capture_output=True, text=True, timeout=120)
    CALLS[-1]['res'] = (p.stdout + p.stderr)[:300]
    return json.dumps({'out': p.stdout + p.stderr, 'code': p.returncode})
INIT = r"""
if (window === window.top) {
 localStorage.setItem('ko','1'); localStorage.setItem('kna','1'); localStorage.setItem('kairema.welcome.v1','1');
 localStorage.setItem('kairema.providers.v1', JSON.stringify({c:[{id:'p1',name:'X',model:'m',url:'https://api.groq.com/openai/v1',ok:true}],s:[]}));
 localStorage.setItem('kact','p1');
 window.__script=[]; window.__n=0;
 const back=(id,r)=>{if(r.err){KairemaNative.done(id,r.err);return}KairemaNative.chunk(id,r.out+'\n\u0001exit:'+r.code);KairemaNative.done(id,null)};
 const pend={};
 const bk=(id,cmd,kind)=>{pend[id]=1;if(kind==='termux'){window.__tn=(window.__tn||0)+1;if(window.__tn===window.__stopAt){window.__stopAt=0;setTimeout(()=>window.GEN&&window.GEN.stop(),0)}}setTimeout(()=>{if(pend[id]!==1)return;window.hostBash(kind,cmd).then(j=>{if(pend[id]!==1)return;delete pend[id];back(id,JSON.parse(j))})},kind==='termux'?(window.__slow||0):0)};
 window.KairemaBridge = {hasKey:()=>true,cancel(id){if(pend[id]===1){pend[id]=2;KairemaNative.chunk(id,'\n[остановлено в Kairema]\n\u0001exit:137');KairemaNative.done(id,null)}},copyText:()=>true,saveKey(){},deleteKey(){},termuxStatus:()=>'{}',setOrientation(){},agentKeep(){},agentNotify(){},
  chat(id,prov,msgs){const t=window.__script.shift()||{text:'(сценарий кончился)'};window.__lastChat=[prov,msgs];window.__chatN=(window.__chatN||0)+1;if(window.__chatN===window.__stopChat){window.__stopChat=0;setTimeout(()=>window.GEN&&window.GEN.stop(),0)};
   setTimeout(()=>{if(t.text)KairemaNative.chunk(id,t.text);if(t.calls)KairemaNative.chunk(id,'\u0004'+JSON.stringify(t.calls.map(c=>({id:'c'+(++window.__n),name:c.name,args:JSON.stringify(c.args)}))));KairemaNative.done(id,null)},5)},
  shell(id,cmd){bk(id,cmd,'shell')},
  termux(id,cmd){bk(id,cmd,'termux')}};
}
"""
RUN = """async(a)=>{Coder.cfg.env='auto';Coder.cfg.dir='kairema-work';Coder.cfg.zip=a.zip;Coder.cfg.mode=a.mode||'auto';Coder.cfg.steps=10;Coder._reset();
  const msgs=[{r:'u',q:'что в архиве?',t:'что в архиве?',parts:[{k:'text',name:'p.zip',agent:a.folder,text:'АРХИВ «p.zip» распакован.\\nПАПКА АГЕНТА: «'+a.folder+'». Файлов: 1.'}]}];
  const box=document.createElement('div');document.body.appendChild(box);
  window.__script=a.script;
  await Coder.respond(msgs,box,'[m] ');
  window.__hist=msgs;
  const last=msgs[msgs.length-1];
  return {t:last.t,err:!!last.err,envAfter:Coder.cfg.env,dirAfter:Coder.cfg.dir,
    ag:(last.ag||[]).map(s=>({n:s.n,st:s.st,o:String(s.o||'')})),wd:last.wd||null}}"""
RUNDIR = """async(a)=>{Coder.cfg.env='auto';Coder.cfg.dir=a.dir;Coder.cfg.zip='termux';Coder.cfg.mode='auto';Coder.cfg.steps=10;Coder._reset();
  const msgs=[{r:'u',q:'список файлов',t:'список файлов'}];
  const box=document.createElement('div');document.body.appendChild(box);
  window.__script=a.script;
  await Coder.respond(msgs,box,'[m] ');
  const last=msgs[msgs.length-1];
  return {t:last.t,err:!!last.err,dirAfter:Coder.cfg.dir,envAfter:Coder.cfg.env,ag:(last.ag||[]).map(s=>({n:s.n,st:s.st,o:String(s.o||'')}))}}"""
def rd(p):
    with open(p, 'rb') as f: return f.read()
def sha(p):
    return hashlib.sha256(rd(p)).hexdigest()
def zipstep(r):
    z = [s for s in r['ag'] if s['n'] == 'zip']
    return z[-1] if z else None
with sync_playwright() as p:
    b = p.chromium.launch(); ctx = b.new_context(viewport={'width': 360, 'height': 780}); ctx.add_init_script(INIT)
    pg = ctx.new_page(); errs = []
    pg.on('pageerror', lambda e: errs.append(str(e))); pg.set_default_timeout(20000)
    pg.expose_function('hostBash', host_bash)
    pg.goto('file://' + UI); pg.wait_for_timeout(5500)
    pg.evaluate("document.querySelectorAll('[data-screen=onboarding]').forEach(x=>x.remove());S.apiMsgs.length=0;show('api')"); pg.wait_for_timeout(500)
    # 1. Переключатель «Архив: песочница / Termux»: по умолчанию песочница, выбор сохраняется
    check('по умолчанию архив идёт в песочницу', pg.evaluate("Coder.cfg.zip")=='sandbox', pg.evaluate("Coder.cfg.zip"))
    pg.evaluate("Coder.panel()"); pg.wait_for_timeout(400)
    seg_btns = pg.locator('[data-z] button')
    check('переключатель архива есть в настройках агента', seg_btns.count()==2, seg_btns.count())
    seg_btns.nth(1).click(); pg.wait_for_timeout(200)
    check('нажатие «Termux» переключает архив на Termux', pg.evaluate("Coder.cfg.zip")=='termux')
    check('выбор сохраняется в localStorage', 'termux' in (pg.evaluate("localStorage.getItem('kairema.coder.v1')") or ''))
    seg_btns.nth(0).click(); pg.wait_for_timeout(200)
    check('нажатие «Песочница» возвращает песочницу', pg.evaluate("Coder.cfg.zip")=='sandbox')
    pg.evaluate("document.querySelectorAll('.sheet-bg,.sheet').forEach(x=>x.remove())")
    make_project('p')
    # 2. Termux включён, Termux отвечает: проект копируется, корень агента = копия
    pg.evaluate("window.__calls=0")
    r = pg.evaluate(RUN, {'zip':'termux','folder':'kairema-work/p','script':[{'calls':[{'name':'list_dir','args':{'path':'.'}}]},{'text':'В архиве Main.kt и README.md.'}]})
    TP = os.path.realpath(TH) + '/kairema-work/p'
    st = zipstep(r)
    check('ход с архивом в Termux завершился ответом модели', r['t'].strip().startswith('В архиве') and not r['err'], r)
    check('шаг «копия в Termux» отмечен готовым', st is not None and st['st']=='ok', st)
    check('копия лежит в $HOME/kairema-work/p', os.path.isfile(TP+'/src/Main.kt'), TP)
    check('файлы скопированы побайтно (большой файл в кусках base64)', os.path.isfile(TP+'/big.bin') and sha(TP+'/big.bin')==sha(SB+'/kairema-work/p/big.bin'))
    check('пустой файл скопирован', os.path.isfile(TP+'/empty.txt') and os.path.getsize(TP+'/empty.txt')==0)
    check('скрипт .sh получил право на запуск', os.path.isfile(TP+'/run.sh') and os.access(TP+'/run.sh', os.X_OK))
    check('node_modules не скопирован', not os.path.exists(TP+'/node_modules'))
    check('.git из архива не скопирован', not os.path.isfile(TP+'/.git/HEAD') or rd(TP+'/.git/HEAD')!=b'ref')
    term_cmds = [c['cmd'] for c in CALLS if c['b']=='termux' and 'base64' not in c['cmd'] and 'termux-ok' not in c['cmd']]
    check('команды агента идут в Termux, в папке копии', any('"$HOME"/\'kairema-work/p\'' in c for c in term_cmds) and any('ls -1Ap' in c for c in term_cmds), term_cmds[-3:])
    check('после хода среда и папка вернулись к прежним', r['envAfter']=='auto' and r['dirAfter']=='kairema-work', r)
    check('папка хода запомнена в сообщении (для отката)', r['wd'] and r['wd'].get('dir')=='kairema-work/p' and r['wd'].get('be')=='termux', r['wd'])
    # 3. Повтор хода в том же чате: копия переиспользуется, правки не затираются, новая папка не создаётся
    pg.evaluate("window.__x=0")
    with open(TP+'/README.md','wb') as f: f.write(b'EDITED\n')
    r2 = pg.evaluate(RUN, {'zip':'termux','folder':'kairema-work/p','script':[{'text':'Ок.'}]})
    check('повтор хода использует ту же копию', zipstep(r2) is not None and 'уже в Termux' in zipstep(r2)['o'], zipstep(r2))
    check('существующая копия не перезаписана', rd(TP+'/README.md')==b'EDITED\n')
    check('второй папки p-2 нет', not os.path.exists(os.path.realpath(TH)+'/kairema-work/p-2'))
    # 4. Имя занято в Termux: новая папка с суффиксом, чужое не трогаем
    keep = os.path.realpath(TH)+'/kairema-work/q/keep.txt'
    mkf(keep, b'keep')
    make_project('q')
    r3 = pg.evaluate(RUN, {'zip':'termux','folder':'kairema-work/q','script':[{'text':'Готово.'}]})
    TQ = os.path.realpath(TH)+'/kairema-work/q-2'
    check('занятое имя: копия идёт в q-2', os.path.isfile(TQ+'/src/Main.kt') and zipstep(r3) and zipstep(r3)['st']=='ok', zipstep(r3))
    check('существующий проект q не тронут', rd(keep)==b'keep' and not os.path.exists(os.path.realpath(TH)+'/kairema-work/q/src'))
    # 5. Команда вне папки проекта спрашивается даже в «Полный авто»
    victim = os.path.realpath(TH)+'/victim.txt'; mkf(victim, b'v')
    pg.evaluate("""()=>{window.__res=undefined;window.__p=(async()=>{const a={zip:'termux',folder:'kairema-work/p',script:[{calls:[{name:'run_command',args:{command:'touch "$HOME/made.txt"'}}]},{calls:[{name:'run_command',args:{command:'echo ok > done.txt'}}]},{text:'Готово.'}]};
        window.__res=await (%s)(a)})()}""" % RUN)
    pg.wait_for_selector("text=Выполнить команду?", timeout=20000)
    body = pg.locator('.sheet pre, .cdp').first.text_content()
    check('запрос подтверждения помечен «вне папки проекта»', 'ВНЕ ПАПКИ ПРОЕКТА' in body, body[:200])
    pg.get_by_role('button', name='Отказать', exact=True).first.click()
    pg.wait_for_function("window.__res!==undefined", timeout=30000)
    r5 = pg.evaluate("window.__res")
    check('отклонённая команда не выполнилась (made.txt не создан)', not os.path.exists(os.path.realpath(TH)+'/made.txt'))
    check('команда в папке проекта выполнилась без вопроса (done.txt)', os.path.isfile(TP+'/done.txt'), [s for s in r5['ag']])
    check('ход завершился после отказа', r5['t'].strip()=='Готово.' and not r5['err'], r5)
    # 6. Откат правок ведёт в копию Termux (шаг записи, потом откат кнопкой)
    r6 = pg.evaluate(RUN, {'zip':'termux','folder':'kairema-work/p','script':[{'calls':[{'name':'write_file','args':{'path':'NEW.txt','content':'new\\n'}}]},{'text':'Записал NEW.txt.'}]})
    check('файл записан в копию Termux', os.path.isfile(TP+'/NEW.txt'))
    pg.evaluate("document.querySelectorAll('.sheet-bg,.sheet').forEach(x=>x.remove())")
    rb = pg.locator('.cda button', has_text='Откатить').first
    check('под ответом есть кнопка отката', rb.count()>0)
    rb.click(); pg.wait_for_timeout(300)
    pg.get_by_role('button', name='Откатить', exact=True).first.click(); pg.wait_for_timeout(1500)
    check('откат удалил NEW.txt в копии Termux', not os.path.exists(TP+'/NEW.txt'))
    # 7. Termux недоступен: откат на песочницу с причиной
    TX['up'] = False
    make_project('r')
    pg.evaluate("document.querySelectorAll('.sheet-bg,.sheet').forEach(x=>x.remove())")
    n7 = len(CALLS)
    r7 = pg.evaluate(RUN, {'zip':'termux','folder':'kairema-work/r','script':[{'calls':[{'name':'list_dir','args':{'path':'.'}}]},{'text':'Ок.'}]})
    z7 = zipstep(r7)
    check('Termux недоступен: шаг с причиной и статусом «no»', z7 is not None and z7['st']=='no' and 'Termux недоступен' in z7['o'], z7)
    rc = [c['cmd'] for c in CALLS[n7:] if c['b']=='shell' and "'kairema-work/r'" in c['cmd']]
    check('Termux недоступен: команды агента в песочнице, в папке архива', len(rc)>0 and not any(c['b']=='termux' and 'kairema-work/r' in c['cmd'] for c in CALLS[n7:]), rc[:1])
    check('Termux недоступен: ход завершился', r7['t'].strip()=='Ок.' and not r7['err'], r7)
    check('Termux недоступен: среда и папка прежние', r7['envAfter']=='auto' and r7['dirAfter']=='kairema-work', r7)
    TX['up'] = True
    # 8. Termux не даёт записи: в $HOME/kairema-work лежит файл
    bad_home = os.path.join(WORK, 'termux-bad'); os.makedirs(bad_home)
    mkf(bad_home+'/kairema-work', 'не папка'.encode('utf-8'))
    TX['home'] = bad_home
    make_project('s')
    r8 = pg.evaluate(RUN, {'zip':'termux','folder':'kairema-work/s','script':[{'text':'Ок.'}]})
    z8 = zipstep(r8)
    check('нет записи в $HOME/kairema-work: откат на песочницу с причиной', z8 is not None and z8['st']=='no' and 'kairema-work' in z8['o'] and r8['t'].strip()=='Ок.', z8)
    TX['home'] = TH
    # 9. Симлинк kairema-work ведёт наружу: копия не делается
    link_home = os.path.join(WORK, 'termux-link'); outside = os.path.join(WORK, 'outside'); os.makedirs(link_home); os.makedirs(outside)
    os.symlink(outside, link_home+'/kairema-work')
    TX['home'] = link_home
    make_project('t')
    r9 = pg.evaluate(RUN, {'zip':'termux','folder':'kairema-work/t','script':[{'text':'Ок.'}]})
    z9 = zipstep(r9)
    check('симлинк наружу: копия отклонена (канонический путь)', z9 is not None and z9['st']=='no' and 'за пределы' in z9['o'], z9)
    check('симлинк наружу: внешняя папка не тронута', os.listdir(outside)==[])
    TX['home'] = TH
    # 10. Проект больше 12 МБ: в Termux не копируется
    make_project('big', big=True)
    r10 = pg.evaluate(RUN, {'zip':'termux','folder':'kairema-work/big','script':[{'text':'Ок.'}]})
    z10 = zipstep(r10)
    check('проект больше 12 МБ: откат на песочницу с причиной', z10 is not None and z10['st']=='no' and '12 МБ' in z10['o'], z10)
    check('проект больше 12 МБ: в Termux ничего не создано', not os.path.exists(TH+'/kairema-work/big'))
    # 11. «Стоп» во время копирования (0.51.1): копия отменяется, папка убирается, модель не вызывается
    make_project('st')
    n11 = len(CALLS)
    pg.evaluate("window.__slow=300; window.__tn=0; window.__stopAt=4; window.__r11=undefined")
    pg.evaluate("(a)=>{(%s)(a).then(r=>{window.__r11=r})}" % RUN, {'zip':'termux','folder':'kairema-work/st','script':[{'text':'НЕ ДОЛЖНО'}]})
    pg.wait_for_function("window.__r11!==undefined", timeout=20000)
    pg.evaluate("window.__slow=0")
    r11 = pg.evaluate("window.__r11")
    z11 = zipstep(r11)
    check('«Стоп» во время копии: ход завершился без ответа модели', r11 is not None and r11['t'].strip()=='Остановлено.', r11)
    check('«Стоп» во время копии: шаг копии отмечен остановленным', z11 is not None and z11['st']=='no' and 'Остановлено' in z11['o'], z11)
    check('«Стоп» во время копии: ход модели не запущен', pg.evaluate("window.__script.length")==1)
    tc11 = [c for c in CALLS[n11:] if c['b']=='termux']
    check('«Стоп» во время копии: копирование не продолжилось (после остановки в Termux ничего не ушло)', bool(tc11) and not any('base64 -d' in c['cmd'] for c in tc11) and not any('find . -type f -exec wc -c' in c['cmd'] for c in tc11), [c['cmd'][:60] for c in tc11[-3:]])
    check('«Стоп» во время копии: папка сохранена как точка сохранения', os.path.isdir(os.path.realpath(TH)+'/kairema-work/st'))
    check('«Стоп» во время копии: точка сохранения записана', 'kairema-work/st' in (pg.evaluate("localStorage.getItem('kairema.coder.zipresume.v1')") or ''))
    check('«Стоп» во время копии: среда и папка прежние', pg.evaluate("Coder.cfg.env")=='auto' and pg.evaluate("Coder.cfg.dir")=='kairema-work')
    # 12. Продолжение после «Стоп» (0.52.0): готовые файлы не копируются заново, результат побайтно верен, точка снимается
    # 40 файлов по 4000 байт: первая пачка (до ~90000 знаков) гарантированно полностью готова, вторая отменяется
    RS_SRC = SB + '/kairema-work/rs'
    RS_DST = os.path.realpath(TH) + '/kairema-work/rs'
    mkf(RS_SRC + '/src/Main.kt', b'fun main() {}\n'); mkf(RS_SRC + '/README.md', b'# r\n'); mkf(RS_SRC + '/run.sh', b'#!/bin/sh\necho run\n'); mkf(RS_SRC + '/empty.txt', b'')
    for i in range(40):
        mkf(RS_SRC + '/many/f%02d.bin' % i, bytes([i]) * 4000)
    rel = ['src/Main.kt', 'README.md', 'run.sh', 'empty.txt'] + ['many/f%02d.bin' % i for i in range(40)]
    pg.evaluate("window.__tn=0; window.__stopAt=5; window.__r12=undefined")
    pg.evaluate("(a)=>{(%s)(a).then(r=>{window.__r12=r})}" % RUN, {'zip': 'termux', 'folder': 'kairema-work/rs', 'script': [{'text': 'НЕ ДОЛЖНО'}]})
    pg.wait_for_function("window.__r12!==undefined", timeout=20000)
    r12a = pg.evaluate("window.__r12")
    check('шаг 12: «Стоп» на середине копии: ход остановлен', r12a['t'].strip() == 'Остановлено.', r12a)
    check('шаг 12: папка сохранена, точка записана', os.path.isdir(RS_DST) and 'kairema-work/rs' in (pg.evaluate("localStorage.getItem('kairema.coder.zipresume.v1')") or ''))
    def sz(p):
        return os.path.getsize(p) if os.path.isfile(p) else -1
    complete = [p for p in rel if sz(RS_DST + '/' + p) == os.path.getsize(RS_SRC + '/' + p)]
    incomplete = [p for p in rel if p not in complete]
    def pieces(p):
        n = os.path.getsize(RS_SRC + '/' + p)
        if n == 0:
            return 0
        tot = -(-n // 3) * 4
        return -(-tot // 60000)
    expected = sum(pieces(p) for p in incomplete)
    mt = {p: os.path.getmtime(RS_DST + '/' + p) for p in complete}
    n12 = len(CALLS)
    r12b = pg.evaluate(RUN, {'zip': 'termux', 'folder': 'kairema-work/rs', 'script': [{'text': 'Продолжил.'}]})
    z12 = zipstep(r12b)
    reads = [c for c in CALLS[n12:] if c['b'] == 'shell' and 'base64 <' in c['cmd']]
    check('шаг 12: готовые файлы есть (первая пачка прошла целиком)', 0 < len(complete) < len(rel), len(complete))
    check('шаг 12: продолжение читает только недостающие куски', len(reads) == expected, (len(reads), expected, len(complete)))
    check('шаг 12: готовые файлы не переписаны', all(os.path.getmtime(RS_DST + '/' + p) == mt[p] for p in complete))
    check('шаг 12: продолжение в той же папке (rs-2 не создан)', not os.path.exists(os.path.realpath(TH) + '/kairema-work/rs-2') and z12 is not None and 'kairema-work/rs' in z12['o'], z12)
    check('шаг 12: все файлы побайтно совпадают с архивом', all(sha(RS_DST + '/' + p) == sha(RS_SRC + '/' + p) for p in rel))
    check('шаг 12: точка сохранения снята после успеха', 'kairema-work/rs' not in (pg.evaluate("localStorage.getItem('kairema.coder.zipresume.v1')") or ''))
    check('шаг 12: ход модели дошёл до ответа', r12b['t'].strip() == 'Продолжил.' and not r12b['err'], r12b)
    # 13. «Стоп» в агенте (0.52.0): карточка «Точка сохранения», журнал остаётся, «продолжай» получает указание продолжить
    pg.evaluate("window.__chatN=0; window.__stopChat=2; window.__r13=undefined")
    pg.evaluate("(a)=>{(%s)(a).then(r=>{window.__r13=r})}" % RUN, {'zip': 'sandbox', 'folder': 'kairema-work/p', 'script': [{'calls': [{'name': 'list_dir', 'args': {'path': '.'}}]}, {'text': 'Ответ после паузы.'}]})
    pg.wait_for_function("window.__r13!==undefined", timeout=20000)
    r13 = pg.evaluate("window.__r13")
    names13 = [s['n'] for s in r13['ag']]
    check('шаг 13: «Стоп» в агенте: появилась карточка «Точка сохранения»', 'checkpoint' in names13, names13)
    check('шаг 13: ход помечен остановленным (флаг в сообщении)', pg.evaluate("window.__hist[window.__hist.length-1].stopped")==1)
    pg.evaluate("(a)=>{const msgs=window.__hist;msgs.push({r:'u',q:a.q,t:a.q});window.__r13b=undefined;const box=document.createElement('div');document.body.appendChild(box);window.__script=[{text:'Продолжаю с шага 2.'}];Coder.respond(msgs,box,'[m] ').then(()=>{window.__r13b=msgs[msgs.length-1].t})}", {'q': 'продолжай'})
    pg.wait_for_function("window.__r13b!==undefined", timeout=20000)
    lc = pg.evaluate("JSON.stringify(window.__lastChat)")
    check('шаг 13: «продолжай»: модель получает журнал остановленного хода', 'Журнал действий агента' in lc and 'Точка сохранения' in lc)
    check('шаг 13: модель получает указание продолжить с той же точки', '[ПРОДОЛЖЕНИЕ]' in lc and 'остановлен пользователем' in lc)
    check('шаг 13: ход «продолжай» дошёл до ответа', pg.evaluate("window.__r13b")=='Продолжаю с шага 2.')
    # 14. Папка песочницы (полный путь) в режиме Termux: путь не уходит в Termux, ход идёт в песочнице с причиной (0.52.1)
    pg.evaluate("window.__r14=undefined")
    pg.evaluate("(a)=>{(%s)(a).then(r=>{window.__r14=r})}" % RUNDIR, {'dir': SB + '/kairema-work/p', 'script': [{'calls': [{'name': 'list_dir', 'args': {'path': '.'}}]}, {'text': 'Готово 14.'}]})
    pg.wait_for_function("window.__r14!==undefined", timeout=20000)
    r14 = pg.evaluate("window.__r14")
    check('шаг 14: полный путь в Termux: ход в песочнице с причиной', any(x['n'] == 'termux' and 'полным путём' in x['o'] for x in r14['ag']), r14['ag'])
    check('шаг 14: инструменты работают, ответ получен', r14['t'].strip() == 'Готово 14.' and not r14['err'], r14)
    check('шаг 14: путь песочницы не попал в команды Termux', not any(SB in c['cmd'] for c in CALLS if c['b'] == 'termux'))
    # 15. Инициализация папки в Termux не удалась (на её месте файл): ход в песочнице с причиной, инструменты живы
    mkf(TH + '/kairema-work/blocked', 'файл, а не папка'.encode('utf-8'))
    pg.evaluate("window.__r15=undefined")
    pg.evaluate("(a)=>{(%s)(a).then(r=>{window.__r15=r})}" % RUNDIR, {'dir': 'kairema-work/blocked', 'script': [{'calls': [{'name': 'list_dir', 'args': {'path': '.'}}]}, {'text': 'Готово 15.'}]})
    pg.wait_for_function("window.__r15!==undefined", timeout=20000)
    r15 = pg.evaluate("window.__r15")
    check('шаг 15: Termux не создал папку: ход в песочнице с причиной', any(x['n'] == 'termux' and 'не создалась' in x['o'] for x in r15['ag']), r15['ag'])
    check('шаг 15: инициализация в Termux была попытка (команда с папкой)', any('kairema-work/blocked' in c['cmd'] for c in CALLS if c['b'] == 'termux'))
    check('шаг 15: инструменты работают, ответ получен', r15['t'].strip() == 'Готово 15.' and not r15['err'], r15)
    # общая проверка журнала команд Termux за весь прогон: ни /data/user/0/, ни /data/data/, ни пути песочницы
    tcmds = [c['cmd'] for c in CALLS if c['b'] == 'termux']
    check('в журнале команд Termux нет /data/user/0/, /data/data/ и пути песочницы (всего команд: %d)' % len(tcmds),
          not any(('/data/user/0/' in c) or ('/data/data/' in c) or (SB in c) for c in tcmds),
          [c[:80] for c in tcmds if ('/data/' in c or SB in c)][:2])
    check('нет ошибок страницы', not errs, errs)
    b.close()
shutil.rmtree(WORK, ignore_errors=True)
print(f'ИТОГ: {OK} ок, {len(BAD)} провалов')
if BAD: raise SystemExit(1)
