/* Тест 0.70.0: APEX VERIFY (features/verify/verify.js). Без jsdom: hooks.js и verify.js грузятся в vm с заглушками.
   Проверяет классификатор, инъекцию, разбор потока по кускам (тег может прийти по частям), HALT, аудит критиком.
   Запуск: UI_DIR=../../app/src/main/assets/ui/ node verify.test.js  (из папки docs/tests). Успех: строка «ok» в конце. */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const UI = process.env.UI_DIR || path.join(__dirname, '../../app/src/main/assets/ui/');
const read = f => fs.readFileSync(path.join(UI, f), 'utf8');

const store = {};
const calls = [];          // что ушло в Native.run('chat', …)
let reply = [];            // чанки ответа критика
let replyErr = null;
let hang = false;          // true: критик не отвечает (проверка таймаута)
const cancelled = [];      // id запросов, которые Verify отменил

const ctx = {
  console, setTimeout, clearTimeout, Promise, JSON, Math, Date, String, Number, Array, Object, Set, Map, RegExp, WeakMap, WeakSet, Error,
  localStorage: { getItem: k => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); } },
  S: { providers: [{ id: 'prov-1', name: 'Mock', url: 'https://api.example.com/v1', model: 'mock-model', ok: true }] },
  actProv: () => ({ id: 'prov-1', name: 'Mock', url: 'https://api.example.com/v1', model: 'mock-model', ok: true }),
  Feel: { tick() {}, done() {}, error() {} },
  document: { querySelectorAll: () => [] },
  Native: {
    cancel(id) { cancelled.push(id); },
    run(fn, args, on) {
      calls.push({ fn, p: JSON.parse(args[0]), h: JSON.parse(args[1]) });
      if (hang) { const never = new Promise(() => {}); never.id = 77; return never; }
      const pr = new Promise((res, rej) => {
        setTimeout(() => {
          if (replyErr) return rej(new Error(replyErr));
          reply.forEach(c => on(c));
          res();
        }, 0);
      });
      pr.id = 1;
      return pr;
    }
  }
};
ctx.window = ctx;
vm.createContext(ctx);
vm.runInContext(read('core/hooks.js'), ctx);
vm.runInContext(read('features/verify/verify.js'), ctx);
const V = vm.runInContext('Verify', ctx);

const feedAll = (m, text, step) => {
  let out = '';
  for (let i = 0; i < text.length; i += step) out += V.feed(m, null, text.slice(i, i + step));
  return out;
};

// 1. Классификатор: простой и сложный запрос
assert.strictEqual(V.classify('Привет, как дела?'), 'simple');
assert.strictEqual(V.classify('x'.repeat(120)), 'complex', 'от 120 символов сложный');
assert.strictEqual(V.classify('Вот код:\n```js\nlet a=1\n```'), 'complex', 'блок кода сложный');
assert.strictEqual(V.classify('Почему падает with NullPointerException в сервисе'), 'complex', 'ошибка сложная');
assert.strictEqual(V.classify('Напиши функцию с обработкой ошибок ввода'), 'complex', 'форма «ошибок» тоже сложная');
assert.strictEqual(V.classify('Сделай рефакторинг модуля'), 'complex', 'архитектурный маркер сложный');
assert.strictEqual(V.classify('Какая столица Франции?'), 'simple');

// 2. План: режимы и инъекция
assert.strictEqual(V.plan('Привет'), null, 'режим off ничего не добавляет');
V.setMode('smart');
const ps = V.plan('Привет');
assert.strictEqual(ps.cls, 'simple');
assert.strictEqual(ps.tag, false);
assert.strictEqual(ps.temp, 0.2);
assert.ok(!ps.sys.includes('[APEX VERIFICATION PROTOCOL]'), 'простой запрос получает только короткую инструкцию');
const pc = V.plan('Напиши функцию сортировки на Kotlin с ошибкой компиляции в ней и проверь ее');
assert.strictEqual(pc.cls, 'complex');
assert.strictEqual(pc.tag, true);
assert.strictEqual(pc.temp, 0.1);
assert.ok(pc.sys.includes('[APEX VERIFICATION PROTOCOL]'), 'полный протокол в инструкции');
assert.ok(pc.sys.includes('[HALT: MISSING_CONTEXT]'), 'правило воздержания есть');
assert.ok(pc.sys.includes('5. MINIMAL DIFF & NO OVERENGINEERING:'), 'правило 5: без раздувания кода');
assert.ok(pc.sys.includes('Fix ONLY real bugs'), 'правило 5 содержит ограничение правок');
assert.strictEqual(JSON.stringify(pc.req), '{"temp":0.1,"rcap":true}', 'сложный запрос: temp и ограничение размышлений');
assert.strictEqual(JSON.stringify(ps.req), '{"temp":0.2,"rcap":true}', 'простой запрос: temp и ограничение размышлений');
V.setMode('off');

// 3. Разбор потока: тег и блок проверки пришли кусками, по одному символу
V.setMode('smart');
const body1 = 'Итог: функция готова.';
const full1 = '<verify>[CONTEXT] сортировка\n[API_TRUTH] List.sort ок\n[EDGE_CASES] пустой список\n[CONFIDENCE] HIGH</verify>\n\n' + body1;
const m1 = { r: 'a', t: '' };
V.start(m1, null, V.plan('Напиши сортировку с проверкой ошибки компиляции'));
const got1 = feedAll(m1, full1, 1) + V.finish(m1, null);
assert.strictEqual(got1, body1, 'в ответ идёт только текст после </verify>');
assert.strictEqual(m1.vg.st, 'ok');
assert.strictEqual(m1.vg.conf, 'HIGH');
assert.strictEqual(m1.vg.n, 4, 'все четыре проверки найдены');
assert.ok(m1.vg.logs.includes('[EDGE_CASES]'));
assert.ok(!m1.vg.logs.includes('</verify>'), 'закрывающий тег не попадает в лог');
assert.ok(typeof m1.vg.ms === 'number' && m1.vg.ms >= 0);

// 4. Тот же ответ, но кусками по 7 символов: тег режется по границам
const m2 = { r: 'a', t: '' };
V.start(m2, null, V.plan('Напиши сортировку с проверкой ошибки компиляции'));
const got2 = feedAll(m2, full1, 7) + V.finish(m2, null);
assert.strictEqual(got2, body1, 'разрезанный тег не ломает ответ');
assert.strictEqual(m2.vg.st, 'ok');

// 5. Модель не вывела блок: ответ идёт сразу, состояние «не выведена»
const m3 = { r: 'a', t: '' };
V.start(m3, null, V.plan('Напиши сортировку с проверкой ошибки компиляции'));
assert.strictEqual(feedAll(m3, 'Просто ответ без блока проверки.', 5) + V.finish(m3, null), 'Просто ответ без блока проверки.');
assert.strictEqual(m3.vg.st, 'none');

// 6. Очень короткий ответ, который поток не успел отдать: финиш отдаёт остаток буфера
const m4 = { r: 'a', t: '' };
V.start(m4, null, V.plan('Напиши сортировку с проверкой ошибки компиляции'));
assert.strictEqual(V.feed(m4, null, 'Да') + V.finish(m4, null), 'Да', 'буфер не теряется');
assert.strictEqual(m4.vg.st, 'none');

// 7. HALT: вопросы в ответе, состояние «нужны уточнения»
const m5 = { r: 'a', t: '' };
V.start(m5, null, V.plan('Почини падение сервиса на проде с ошибкой'));
const got5 = feedAll(m5, '<verify>[HALT: MISSING_CONTEXT]</verify>\nКакой файл и какая версия?', 9) + V.finish(m5, null);
assert.strictEqual(got5, 'Какой файл и какая версия?');
assert.strictEqual(m5.vg.st, 'halt');

// 8. Простой запрос: блока нет, текст проходит как есть
const m6 = { r: 'a', t: '' };
V.start(m6, null, V.plan('Привет'));
assert.strictEqual(feedAll(m6, 'Привет! Чем помочь?', 4) + V.finish(m6, null), 'Привет! Чем помочь?');
assert.strictEqual(m6.vg.st, 'plain');

// 9. Обрыв во время блока проверки: состояние «оборвана»
const m7 = { r: 'a', t: '' };
V.start(m7, null, V.plan('Напиши сортировку с проверкой ошибки компиляции'));
feedAll(m7, '<verify>[CONTEXT] начал', 3);
V.finish(m7, null);
assert.strictEqual(m7.vg.st, 'cut');

// 10. Разбор ответа критика
assert.strictEqual(V.parseAudit('PASS').st, 'pass');
assert.strictEqual(V.parseAudit('PASS.').st, 'pass');
const f = V.parseAudit('- Метод List.foo не существует\n2. Деление на ноль при пустом списке\n- лишний пункт\n- четвёртый');
assert.strictEqual(f.st, 'found');
assert.strictEqual(f.items.length, 3, 'не больше трёх замечаний');
assert.strictEqual(f.items[0], 'Метод List.foo не существует');
assert.strictEqual(V.parseAudit('').st, 'err');

// 11. Аудит в режиме DUAL: критик получает temperature 0, лимит 250, id провайдера, но не ключ
V.setMode('dual');
reply = ['PASS'];
replyErr = null;
calls.length = 0;
const m8 = { r: 'a', t: 'Ответ на вопрос' };
m8.vg = { mode: 'dual', cls: 'simple', st: 'plain', ms: 0, conf: '', n: 0, logs: '' };
V.done(m8, null, 'Вопрос', ctx.actProv());
assert.strictEqual(m8.vg.audit.st, 'run', 'аудит запущен');
setTimeout(() => {
  try {
    assert.strictEqual(calls.length, 1, 'один вызов критика');
    const c = calls[0];
    assert.strictEqual(c.fn, 'chat');
    assert.strictEqual(c.p.id, 'prov-1', 'критик идёт через id провайдера');
    assert.strictEqual(c.p.temp, 0);
    assert.strictEqual(c.p.maxtok, 250);
    assert.ok(c.p.system.includes('PASS'), 'системная инструкция критика');
    assert.ok(!('key' in c.p) && !('apiKey' in c.p), 'ключа в запросе нет');
    assert.ok(c.h[0].content.includes('Ответ на вопрос'), 'критик видит ответ');
    assert.strictEqual(m8.vg.audit.st, 'pass');
  } catch (e) { console.error(e); process.exitCode = 1; }
  finish2();
}, 30);

function finish2() {
  // 12. Аудит с замечаниями и ошибкой провайдера
  reply = ['- Вызов несуществующего метода'];
  const m9 = { r: 'a', t: 'Текст' };
  m9.vg = { mode: 'dual', cls: 'complex', st: 'ok', ms: 100, conf: 'HIGH', n: 4, logs: '' };
  V.done(m9, null, 'Вопрос', ctx.actProv());
  setTimeout(() => {
    try {
      assert.strictEqual(m9.vg.audit.st, 'found');
      assert.strictEqual(m9.vg.audit.items[0], 'Вызов несуществующего метода');
    } catch (e) { console.error(e); process.exitCode = 1; }
    replyErr = 'нет сети';
    const m10 = { r: 'a', t: 'Текст' };
    m10.vg = { mode: 'dual', cls: 'complex', st: 'ok', ms: 1, conf: '', n: 0, logs: '' };
    V.done(m10, null, 'Вопрос', ctx.actProv());
    setTimeout(() => {
      try {
        assert.strictEqual(m10.vg.audit.st, 'err');
        assert.ok(m10.vg.audit.why.includes('нет сети'));
      } catch (e) { console.error(e); process.exitCode = 1; }
      extraTests();
    }, 30);
  }, 30);
}

function extraTests() {
  // 13. Таймаут критика: запрос отменён, аудит тихо снят без строки об ошибке, поздний ответ не учитывается
  V._cfg.criticTimeoutMs = 40;
  hang = true;
  const m11 = { r: 'a', t: 'Текст' };
  m11.vg = { mode: 'dual', cls: 'complex', st: 'ok', ms: 1, conf: 'HIGH', n: 4, logs: '' };
  V.done(m11, null, 'Вопрос', ctx.actProv());
  setTimeout(() => {
    try {
      assert.ok(!('audit' in m11.vg), 'по таймауту аудит снят без ошибки');
      assert.strictEqual(JSON.stringify(cancelled), '[77]', 'запрос критика отменён через Native.cancel');
    } catch (e) { console.error(e); process.exitCode = 1; }
    hang = false;
    V._cfg.criticTimeoutMs = 15000;

    // 14. Агентский режим (Coder): аудит не запускается и проверка не планируется
    ctx.Coder = { on: () => true };
    calls.length = 0;
    const m12 = { r: 'a', t: 'Текст' };
    m12.vg = { mode: 'dual', cls: 'complex', st: 'ok', ms: 1, conf: '', n: 0, logs: '' };
    V.done(m12, null, 'Вопрос', ctx.actProv());
    try {
      assert.strictEqual(calls.length, 0, 'в агентском режиме критик не вызывается');
      assert.ok(!m12.vg.audit, 'в агентском режиме аудита нет');
      assert.strictEqual(V.plan('Напиши сортировку с проверкой ошибки компиляции'), null, 'в агентском режиме проверка не планируется');
    } catch (e) { console.error(e); process.exitCode = 1; }
    delete ctx.Coder;
    V.setMode('off');
    console.log(process.exitCode ? 'FAIL' : 'ok');
  }, 150);
}
