/* Тест 0.49.0: картинки для моделей без зрения (Caps, Vision). Без jsdom: модули грузятся в vm с заглушками.
   Запуск: UI_DIR=../../app/src/main/assets/ui/ node vision.test.js  (из папки docs/tests). Успех: строка «ok» в конце. */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const UI = process.env.UI_DIR || path.join(__dirname, '../../app/src/main/assets/ui/');
const read = f => fs.readFileSync(path.join(UI, f), 'utf8');

const calls = [];          // что ушло в Native.run('chat', …)
let replies = [];          // что вернёт фейковая модель (чанки)
const store = {};
const ctx = {
  console, setTimeout, clearTimeout, Promise, JSON, Math, Date, String, Number, Array, Object, Set, Map, RegExp,
  localStorage: { getItem: k => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); } },
  toasts: [],
  toast(t) { ctx.toasts.push(t); },
  L: s => s,
  i18nAdd() {},
  Hooks: undefined,
  Media: undefined,
  S: { providers: [] },
  Native: {
    on: true,
    run(fn, args, on) {
      calls.push({ fn, args: args.map(a => JSON.parse(a)) });
      const id = 'r' + calls.length;
      const p = new Promise((res, rej) => {
        setTimeout(() => {
          for (const c of replies) on(c);
          res();
        }, 0);
      });
      p.id = id;
      return p;
    },
    cancel() {}
  }
};
vm.createContext(ctx);
vm.runInContext(read('features/caps/caps.js') + '\n;this.Caps=Caps;', ctx);
vm.runInContext(read('features/vision/vision.js') + '\n;this.Vision=Vision;', ctx);
const { Caps, Vision } = ctx;

const pr = (id, url, model, name) => ({ id, name: name || id, url, model, ok: 1 });
const DEEP = pr('d', 'https://api.deepseek.com/v1', 'deepseek-chat', 'DeepSeek');
const GEM = pr('g', 'https://generativelanguage.googleapis.com/v1beta/openai', 'gemini-2.5-flash', 'Gemini');
const CLAUDE = pr('c', 'https://api.anthropic.com/v1', 'claude-sonnet-5-5', 'Claude');
const GPT = pr('o', 'https://api.openai.com/v1', 'gpt-4o-mini', 'OpenAI');
let n = 0;
let chain = Promise.resolve();   // проверки идут по очереди: у них общее состояние (S.providers, Caps)
const ok = (name, fn) => {
  chain = chain.then(async () => {
    try { await fn(); n++; } catch (e) { console.log('ПРОВАЛ:', name, '\n ', e.message); process.exitCode = 1; }
  });
};

// --- Caps: кто видит картинки
ok('DeepSeek не видит картинки', () => assert.strictEqual(Caps.vision(DEEP), false));
ok('Claude видит', () => assert.strictEqual(Caps.vision(CLAUDE), true));
ok('GPT-4o видит', () => assert.strictEqual(Caps.vision(GPT), true));
ok('Qwen-VL видит', () => assert.strictEqual(Caps.vision(pr('q', 'https://x.example/v1', 'qwen2.5-vl-7b')), true));
ok('GLM-4.5V видит, GLM-4.5 нет', () => {
  assert.strictEqual(Caps.vision(pr('z', 'https://x.example/v1', 'glm-4.5v')), true);
  assert.strictEqual(Caps.vision(pr('z2', 'https://x.example/v1', 'glm-4.5')), false);
});
ok('Llama 3.1 текстовая, Llama 3.2 11B видит', () => {
  assert.strictEqual(Caps.vision(pr('l', 'https://x.example/v1', 'llama-3.1-8b-instruct')), false);
  assert.strictEqual(Caps.vision(pr('l2', 'https://x.example/v1', 'llama-3.2-11b-vision')), true);
});
ok('неизвестная модель: null (не ясно, тогда описываем через помощника)', () => {
  assert.strictEqual(Caps.vision(pr('u', 'https://x.example/v1', 'my-model')), null);
});
ok('список OpenRouter важнее имени', () => {
  Caps.learn('or', [{ id: 'vendor/vis', vis: true }, { id: 'vendor/text', vis: false }]);
  assert.strictEqual(Caps.vision(pr('or', 'https://openrouter.ai/api/v1', 'vendor/vis')), true);
  assert.strictEqual(Caps.vision(pr('or', 'https://openrouter.ai/api/v1', 'vendor/text')), false);
});

// --- sees и помощник
ok('sees: только true', () => {
  assert.strictEqual(Vision.sees(DEEP), false);
  assert.strictEqual(Vision.sees(CLAUDE), true);
  assert.strictEqual(Vision.sees(pr('u', 'https://x.example/v1', 'my-model')), false);
  assert.strictEqual(Vision.sees(null), false);
});
ok('помощник: первый подключённый провайдер, который видит', () => {
  ctx.S.providers = [DEEP, GEM];
  assert.strictEqual(Vision.helper().id, 'g');
  ctx.S.providers = [DEEP, { ...GEM, ok: 0 }];
  assert.strictEqual(Vision.helper(), null, 'непроверенный ключ не берём');
  ctx.S.providers = [DEEP];
  assert.strictEqual(Vision.helper(), null);
});

// --- describe: формат запроса по провайдеру
const chunks = ['\u0005Модель думает…', 'Скриншот\n', 'Ошибка: 404', '\u0002{"u":1}'];
ok('describe для OpenAI-формата шлёт image_url и отдаёт текст без служебных чанков', async () => {
  replies = chunks; calls.length = 0;
  const text = await Vision.describe({ name: 'a.png', mime: 'image/png', data: 'QUJD' }, GEM);
  assert.strictEqual(text, 'Скриншот\nОшибка: 404');
  const msg = calls[0].args[1][0];
  assert.strictEqual(msg.content[0].type, 'image_url');
  assert.strictEqual(msg.content[0].image_url.url, 'data:image/png;base64,QUJD');
  assert.strictEqual(calls[0].args[0].model, 'gemini-2.5-flash');
});
ok('describe для Anthropic шлёт блок image', async () => {
  replies = ['ок']; calls.length = 0;
  await Vision.describe({ name: 'b.jpg', mime: 'image/jpeg', data: 'QUJD' }, CLAUDE);
  assert.strictEqual(calls[0].args[1][0].content[0].type, 'image');
  assert.strictEqual(calls[0].args[1][0].content[0].source.data, 'QUJD');
});
ok('describe без данных картинки отказывает', async () => {
  let err = null;
  try { await Vision.describe({ name: 'c.png', mime: 'image/png' }, GEM); } catch (e) { err = e; }
  assert.ok(err && /недоступна/.test(err.message));
});

// --- prepare: описания только для моделей без зрения, без повторов
const msgsWithImage = () => [{ r: 'u', t: 'что на фото?', parts: [{ k: 'image', name: 'f.jpg', mime: 'image/jpeg', data: 'QUJD' }] }];
ok('prepare: модель с зрением ничего не запрашивает', async () => {
  ctx.S.providers = [CLAUDE, GEM]; calls.length = 0;
  const m = msgsWithImage();
  await Vision.prepare(m, CLAUDE);
  assert.strictEqual(calls.length, 0);
  assert.strictEqual(m[0].parts[0].desc, undefined);
});
ok('prepare: DeepSeek получает описание через Gemini и оно сохраняется в части', async () => {
  ctx.S.providers = [DEEP, GEM]; calls.length = 0; replies = ['Скриншот с ошибкой'];
  const m = msgsWithImage();
  await Vision.prepare(m, DEEP);
  assert.strictEqual(m[0].parts[0].desc, 'Скриншот с ошибкой');
  assert.strictEqual(m[0].parts[0].descBy, 'Gemini');
  assert.strictEqual(calls.length, 1);
  await Vision.prepare(m, DEEP);
  assert.strictEqual(calls.length, 1, 'второй раз не просим');
});
ok('prepare без помощника: ничего не падает, есть подсказка', async () => {
  ctx.S.providers = [DEEP]; calls.length = 0; ctx.toasts.length = 0;
  const m = msgsWithImage();
  await Vision.prepare(m, DEEP);
  assert.strictEqual(calls.length, 0);
  assert.strictEqual(m[0].parts[0].desc, undefined);
  assert.ok(ctx.toasts.some(t => /Gemini или GPT-4o/.test(t)));
});

// --- note: что видит модель вместо картинки
ok('note с описанием: помечено, что описала другая модель', () => {
  const t = Vision.note({ name: 'f.jpg', desc: 'Таблица 3 строки', descBy: 'Gemini' });
  assert.ok(t.includes('Таблица 3 строки') && t.includes('«Gemini»') && t.includes('не придумывай'));
});
ok('note без описания: честная пометка, не угадывать', () => {
  const t = Vision.note({ name: 'f.jpg' });
  assert.ok(t.includes('не умеет видеть изображения') && t.includes('Не угадывай'));
});

// --- маршрут: как передать картинку текущей модели
const UNK = pr('u', 'https://x.example/v1', 'my-model', 'Unknown');
ok('маршрут: Claude напрямую; DeepSeek без помощника: none', () => {
  ctx.S.providers = [CLAUDE];
  assert.strictEqual(Vision.route(CLAUDE), 'native');
  ctx.S.providers = [DEEP];
  assert.strictEqual(Vision.route(DEEP), 'none');
});
ok('маршрут: DeepSeek с помощником: desc', () => {
  ctx.S.providers = [DEEP, GEM];
  assert.strictEqual(Vision.route(DEEP), 'desc');
});
ok('маршрут: неизвестная модель без помощника: native (как раньше)', () => {
  ctx.S.providers = [UNK];
  assert.strictEqual(Vision.route(UNK), 'native');
});
ok('маршрут: неизвестная модель с помощником: desc', () => {
  ctx.S.providers = [UNK, GEM];
  assert.strictEqual(Vision.route(UNK), 'desc');
});
ok('prepare для неизвестной модели без помощника ничего не делает (картинка идёт как есть)', async () => {
  ctx.S.providers = [UNK]; calls.length = 0;
  const m = msgsWithImage();
  await Vision.prepare(m, UNK);
  assert.strictEqual(calls.length, 0);
  assert.strictEqual(m[0].parts[0].desc, undefined);
});

chain.then(() => console.log(process.exitCode ? 'есть провалы: ' + n + ' прошло' : 'ok: ' + n + ' проверок'));
