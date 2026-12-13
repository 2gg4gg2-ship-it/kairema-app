"""Тест 0.61.0: в feature-CSS нет литеральных радиусов, размеров и весов шрифта (всё через токены из core/styles.css, раздел 01a),
и нет шорткатов font:, у которых потерялось имя свойства. Статический тест, браузер не нужен.
Запуск: python3 -I docs/tests/tokens061.test.py"""
import os, re, glob
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '../../app/src/main/assets/ui'))
OK = 0; BAD = []
def check(n, c, i=''):
    global OK
    if c: OK += 1; print('ok  ', n)
    else: BAD.append(n); print('FAIL', n, i)
files = [f for f in sorted(glob.glob(ROOT + '/features/*/*.css')) if not f.endswith('features/fonts/fonts.css')]
check('найдены feature-CSS файлы', len(files) >= 30, len(files))
css = {f: open(f, encoding='utf-8').read() for f in files}
def hits(rx):
    out = []
    for f, s in css.items():
        for m in re.finditer(rx, s):
            out.append(os.path.relpath(f, ROOT) + ': ' + s[max(0, m.start() - 20):m.end() + 10].replace('\n', ' '))
    return out
lit_r = hits(r'(?<![\w-])border-radius\s*:\s*[^;{}]*?\b\d+(?:\.\d+)?(?:px|%)')
check('радиусы: литералов px/% в feature-CSS нет (кроме 0)', not lit_r, lit_r[:5])
lit_fs = hits(r'(?<![\w-])font-size\s*:\s*\d+(?:\.\d+)?px')
check('размеры: font-size в px только через токены', not lit_fs, lit_fs[:5])
lit_fsh = hits(r'(?<![\w-])font\s*:\s*(?:italic\s+)?(?:\d{3}\s+)?\d+(?:\.\d+)?px')
check('размеры: шорткат font: в px только через токены', not lit_fsh, lit_fsh[:5])
lit_fw = hits(r'(?<![\w-])font-weight\s*:\s*\d{3}')
check('веса: font-weight числом не пишется (есть токены)', not lit_fw, lit_fw[:5])
lost = hits(r'[;{]\s*var\(--f[ws]-[a-z0-9]+\)')
check('шорткат font: не потерял имя свойства', not lost, lost[:5])
tok = open(os.path.join(ROOT, 'core/styles.css'), encoding='utf-8').read()
need = ['--r-xs', '--r-sm', '--r-md', '--r-lg', '--r-xl', '--r-2xl', '--r-pill', '--r-circle', '--fs-2xs', '--fs-xs', '--fs-sm', '--fs-md',
        '--fs-body', '--fs-lg', '--fs-xl', '--fs-2xl', '--fs-3xl', '--fs-4xl', '--fs-5xl', '--fs-6xl', '--fw-regular', '--fw-medium', '--fw-semibold', '--fw-bold']
miss = [t for t in need if not re.search(re.escape(t) + r'\s*:', tok)]
check('все токены шкалы объявлены в core/styles.css', not miss, miss)
used = set(re.findall(r'var\((--(?:r|fs|fw)-[a-z0-9]+)\)', ''.join(css.values())))
unknown = sorted(u for u in used if not re.search(re.escape(u) + r'\s*:', tok))
check('feature-CSS не ссылается на несуществующие токены', not unknown, unknown)
print(f'ИТОГ: {OK} ок, {len(BAD)} провалов', BAD)
raise SystemExit(1 if BAD else 0)
