# Тесты интерфейса

Тесты загружают `index.html` в jsdom, подменяют мост `window.KairemaBridge` и `fetch`, и проходят сценарии.

Запуск:
```
cd docs/tests
npm i jsdom
UI_DIR=../../app/src/main/assets/ui/ node auth.test.js
UI_DIR=../../app/src/main/assets/ui/ node sync.test.js
UI_DIR=../../app/src/main/assets/ui/ node terminal.test.js
UI_DIR=../../app/src/main/assets/ui/ node search.test.js
UI_DIR=../../app/src/main/assets/ui/ node understand.test.js
UI_DIR=../../app/src/main/assets/ui/ node ui031.test.js
UI_DIR=../../app/src/main/assets/ui/ node welcome.test.js
UI_DIR=../../app/src/main/assets/ui/ node menu.test.js
```
Playwright (Chromium), без jsdom: `python3 -I docs/tests/ui020.test.py` и `python3 -I docs/tests/ui021.test.py` (0.23: роли и «/», сжатие, ветки, диффы и откат).

Тест 0.54.0 (github0540, 15 проверок): подключение GitHub в настройках агента: токен только в Keystore, список, скачивание меняет папку агента, ошибка GitHub видна. Kotlin: `sh docs/tests/kotlin_local.sh` включает GithubRulesTest (46 тестов вместе с прежними). Тест 0.53.1: правка промпта агента (короткий текст между шагами, итог до 5 строк) проверена тестами coder039, agent043, agent044, vision046; поведение реальной модели не проверено. Тест 0.53.0 (think0530, 15 проверок): размышления без пустых строк режутся на шаги; заголовок «Думает… N с» → «Размышление: N с», свёрнуто; агент показывает размышления блоком и не пишет их в ответ. Тест 0.52.1 (zip051, 66 проверок): пути стенда как в Android; в журнале команд Termux нет `/data/user/0/` и `/data/data/`; если Termux не создал папку, ход уходит в песочницу с причиной. Тест 0.52.0 (zip051, 59 проверок): «Стоп» сохраняет папку копии, продолжение копии читает только недостающие куски, «Стоп» в агенте даёт карточку «Точка сохранения» и «продолжай» получает журнал. Тест 0.51.0: `python3 -I docs/tests/zip051.test.py` (Playwright, настоящий bash для песочницы и для Termux): переключатель архива, копия в `$HOME/kairema-work`, суффикс -2, откат на песочницу с причиной, симлинк наружу, лимит 12 МБ, подтверждение команд вне папки проекта, «Стоп» во время копии (0.51.1, проверка 11). Тесты Kotlin (`ZipTextTest`, zip-slip и лимиты объёма) запускаются `sh docs/tests/kotlin_local.sh`.

Тест 0.50.0: `python3 -I docs/tests/zip048.test.py` (Playwright): ход с zip идёт в песочнице, корень агента — папка архива, после хода настройки среды и папки возвращаются.

Тест 0.26.0: `python3 -I docs/tests/ui026.test.py` (Playwright): голос и озвучка удалены, кнопка «Шаблоны», меню «+» плитками (2 в ряд, размеры, режимы, серые пункты), скриншоты в `$SHOTS` (`026_*.png`).

Последняя строка вывода `ERRORS: none` означает успех.

Тесты 0.49.0: `node docs/tests/vision.test.js` (Node, без jsdom: картинки для моделей без зрения, маршруты), `python3 -I docs/tests/vision046.test.py` (Playwright: DeepSeek получает описание от Gemini, архив идёт агенту).

- `auth.test.js`: настройка сервера, вход по коду и паролю, выход, обновление токена.
- `sync.test.js`: два «телефона» с общим поддельным сервером: отправка, получение, удаление, смена аккаунта, ошибки.
- `search.test.js`: поиск по чатам и коду (подсветка, фильтры, переход в чат), повтор ответа без результатов веб-поиска.
- `terminal.test.js`: Termux и оболочка Android, проверка Termux с запросом разрешения, режим агента, остановка на опасной команде.

Как писать новый тест: скопируй один из файлов, подмени нужные методы моста, вызывай функции приложения через `window.eval(...)`
и проверяй DOM. Селекторы выбирай по смыслу (`data-*`, текст), а не по классам оформления: дизайн меняется.

## Тест 0.20.0 (Python, Playwright)
`python3 docs/tests/ui020.test.py` (нужны пакет playwright и Chromium). Проверяет в браузере с подменой мостов: токен моста, возможности модели
(картинки и Think на примере cohere/north-mini-code), клавиатурный класс `.kb`, входящее «Поделиться», резервную копию (сохранение и восстановление).
Настоящий Android и Kotlin он не запускает. Скриншоты кладёт в папку из переменной `SHOTS` (по умолчанию /tmp).

Тест 0.27.0: `python3 -I docs/tests/term027.test.py` (терминал и совместимость моделей, настоящий /bin/sh) и `python3 -I docs/tests/help027.test.py [папка_скриншотов]` (Справка: карточка в Настройках, 14 статей, поиск, «?», тёмная и светлая тема).

Тесты 0.32.0: `node docs/tests/pdf031.test.js` (чтение PDF, файлы в `docs/tests/fixtures`), `python3 -I docs/tests/attach031.test.py` (выбор фото и PDF с подменой моста), `python3 -I docs/tests/preview031.test.py /tmp` (предпросмотр: кнопки −/+, поворот). Kotlin они не запускают.

Тест 0.33.0: `python3 -I docs/tests/model033.test.py /tmp` (факты о модели в подсказке, просмотр вложений в поле ввода, метка «Поиск», подписи в меню «+»).

Тест 0.45.0: `cd docs/tests && UI_DIR=../../app/src/main/assets/ui/ node sx044.test.js` (раскладка настроек: плитки, группы, «Дополнительно», неизвестные строки).

Тесты 0.47.0: `node docs/tests/game047.test.js` (движок: бот проходит 10 уровней и босса), `python3 -I docs/tests/game047.test.py /tmp` (игра в браузере: меню, уровни, прыжок, пауза, поворот, плашка «Нет сети», босс).

