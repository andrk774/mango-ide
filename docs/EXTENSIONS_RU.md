# Расширения для Mango IDE на Windows x64

Нажмите **Ctrl+Shift+X** и вставьте в поиск одну строку из таблицы целиком, например `@id:esbenp.prettier-vscode`. Сверьте издателя и назначение, затем нажмите **Установить**. Если потребуется, перезагрузите окно. Устанавливайте только нужное для текущего проекта. Расширения могут читать файлы, выполнять программы и отправлять данные в сеть.

- В сборке с галереей **Open VSX** поиск работает через панель расширений. В старых версиях без галереи откройте [Open VSX](https://open-vsx.org/), найдите нужный пакет и выберите версию для Windows x64 или универсальную. Скачанный файл устанавливается через **Ctrl+Shift+X → … → Установить из VSIX**.
- Отдельная команда **Ctrl+Shift+P → Mango: каталог расширений** показывает небольшой список с закреплёнными версиями и проверкой SHA-256. Внешние пакеты в галерее обновляются независимо.
- Для управления установленными расширениями введите `@installed`. Для проверки встроенных компонентов введите `@builtin`.

## Что уже есть

В редакторе есть поддержка JavaScript и TypeScript, HTML, CSS, Emmet, Git и GitHub. Для локальной работы с Git нужен установленный Git. В Markdown откройте предпросмотр сочетанием **Ctrl+Shift+V** или рядом с текстом через **Ctrl+K**, затем **V**. Подсветка пар скобок включается настройкой `editor.bracketPairColorization.enabled`.

## Помощники ИИ

Встроенный Mango открывается по **Ctrl+Alt+M**. Для [ревью через Codex SDK](CODEX_INTEGRATION.md) можно вызвать команду **Mango: проверить код через Codex**. Другие помощники используют собственные настройки, учётные записи и лимиты. Ключ из Mango автоматически им не передаётся.

| Задача | Поиск в расширениях | Что учесть |
|---|---|---|
| Claude Code от Anthropic | `@id:Anthropic.claude-code` | Версия 2.1.358 требует доверенную рабочую папку. Проверяйте источник кода перед предоставлением доверия. |
| Codex от OpenAI | `@id:openai.chatgpt` | Версия 26.51218.102019 запрашивает экспериментальные API и пакет `openai.codex-audio`. Доступность всех функций в Mango требует проверки. |
| Cline | `@id:saoudrizwan.claude-dev` | Настройте провайдера и разрешения внутри Cline. |
| Tabnine | `@id:TabNine.tabnine-vscode` | Проверьте условия учётной записи и правила передачи кода. |

## Повседневная работа

| Задача | Вставить в поиск |
|---|---|
| Правила отступов и перевода строк из .editorconfig | `@id:EditorConfig.EditorConfig` |
| Prettier для JS, TS, HTML и CSS | `@id:esbenp.prettier-vscode` |
| Проверка правил ESLint в проекте | `@id:dbaeumer.vscode-eslint` |
| Ошибки прямо в строке кода | `@id:usernamehw.errorlens` |
| Подсказки путей к файлам | `@id:christian-kohler.path-intellisense` |
| Закладки | `@id:alefragnani.Bookmarks` |
| Цветные пометки в комментариях | `@id:aaron-bond.better-comments` |
| Проверка орфографии | `@id:streetsidesoftware.code-spell-checker` |
| Русский словарь для проверки орфографии | `@id:streetsidesoftware.code-spell-checker-russian` |
| Значки файлов Material Icon Theme | `@id:PKief.material-icon-theme` |
| Другой набор значков vscode-icons | `@id:vscode-icons-team.vscode-icons` |

## Python

Установите Python отдельно и выберите интерпретатор проекта. Для форматирования выберите один инструмент, например Ruff или Black.

| Задача | Вставить в поиск |
|---|---|
| Python от Microsoft | `@id:ms-python.python` |
| Отладчик Python | `@id:ms-python.debugpy` |
| Ruff для проверки и форматирования | `@id:charliermarsh.ruff` |
| Black Formatter | `@id:ms-python.black-formatter` |
| Подсказки и проверка типов basedpyright | `@id:detachhead.basedpyright` |

## Веб, документация и тесты

| Задача | Вставить в поиск |
|---|---|
| Предпросмотр HTML в редакторе через Live Preview | `@id:ms-vscode.live-server` |
| Обновление страницы в браузере через Live Server | `@id:ritwickdey.LiveServer` |
| Одновременное переименование HTML-тегов | `@id:formulahendry.auto-rename-tag` |
| Переход к CSS-правилам через CSS Peek | `@id:pranaygp.vscode-css-peek` |
| Tailwind CSS IntelliSense | `@id:bradlc.vscode-tailwindcss` |
| Vue | `@id:Vue.volar` |
| Расширенный предпросмотр Markdown | `@id:shd101wyy.markdown-preview-enhanced` |
| Отладка JavaScript и Node.js | `@id:ms-vscode.js-debug` |
| Запуск отдельного теста Jest Runner | `@id:firsttris.vscode-jest-runner` |
| Интеграция Jest | `@id:Orta.vscode-jest` |
| Интеграция Vitest | `@id:vitest.explorer` |
| HTTP-запросы из файлов .http | `@id:humao.rest-client` |
| Графический HTTP-клиент Thunder Client | `@id:rangav.vscode-thunder-client` |

Для тестов нужны зависимости самого проекта. Не храните реальные токены в .http, примерах или общих настройках Git.

## Git, совместная работа, серверы и базы

| Задача | Вставить в поиск |
|---|---|
| Авторство строк и изменения через GitLens | `@id:eamodio.gitlens` |
| Граф веток Git Graph | `@id:mhutchie.git-graph` |
| История файлов и коммитов Git History | `@id:donjayamanne.githistory` |
| Совместное редактирование через Open Collaboration Tools | `@id:typefox.open-collaboration-tools` |
| Подключение по SSH | `@id:jeanp413.open-remote-ssh` |
| Контейнеры | `@id:ms-azuretools.vscode-containers` |
| SQLTools, базовое расширение | `@id:mtxr.sqltools` |
| Драйвер SQLTools для PostgreSQL | `@id:mtxr.sqltools-driver-pg` |
| Драйвер SQLTools для SQLite | `@id:mtxr.sqltools-driver-sqlite` |
| Драйвер SQLTools для MySQL и MariaDB | `@id:mtxr.sqltools-driver-mysql` |

Установите SQLTools и драйвер нужной базы. Для первого подключения используйте учётную запись с правами только на чтение. Для SSH нужен клиент OpenSSH.

## Что проверено

1 января 2027 года для каждой позиции в таблицах проверена запись Open VSX **win32-x64** или **universal**, доступность загрузки в метаданных и диапазон версий движка для Code-OSS 1.148.0. Публикация в Open VSX не гарантирует успешную активацию. При подготовке справочника расширения не устанавливались. Вход в аккаунты, облачные ответы, работа отладчиков и подключение к удалённым службам не проверялись.

- По точным идентификаторам Microsoft Live Share, Pylance, IntelliCode и Microsoft Remote SSH API Open VSX вернул HTTP 404. Указанные в таблицах альтернативы могут отличаться по функциям. Для просмотра HTML достаточно Live Preview.
- В Open VSX пакеты Bracket Pair Colorizer 2 и Settings Sync от Shan отмечены устаревшими. У второго также отключена загрузка. Для переносимых настроек проекта используйте .editorconfig и согласованные настройки рабочей области без секретов.
- Проверка сборки Mango включает активацию встроенного помощника, импорт Codex SDK и запуск команды версии Codex CLI. Подключение официальных расширений Codex и Claude Code проверяется отдельно.
