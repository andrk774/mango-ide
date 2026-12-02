## Linux 0.1.4: актуальный результат

Чистый native build **PASS**: [linux-container-build-20261202-190941](../evidence/linux-container-build-20261202-190941/report.json), source `d249b08eb39f31f33539315b90fb4137e3d857fd`. Новый checkout был чистым; зависимости, нативные модули и desktop собраны заново. Повторно использованы подготовленный Ubuntu 24.04 toolchain и проверенные кэши загрузок. Готовые неподписанные DEB/TAR.GZ находятся в `artifacts/linux-x64`; [манифест и хеши](../artifacts/linux-x64/manifest.json), [проверка размещения](../evidence/linux-readiness-promotion-0.1.4.json).

Проверены SHA-256, metadata DEB, CLI и ELF linkage в контейнере без сети, от непривилегированного пользователя, с read-only исходниками. Только /tmp размещался в отдельной временной файловой системе. [Проверка](../evidence/linux-container-build-20261202-190941/package-check.json).

Приложение из конечного DEB проверено на WSL2 Ubuntu 26.04.1/Xvfb/GNOME Keyring: защищённое сохранение, полный перезапуск, чтение, удаление и отказ basic_text — PASS. Открытый синтетический ключ в профилях/keyring не найден, реальных API-запросов не было. Sandbox не отключался. [Итог](../evidence/linux-clean-payload-20261202/summary.json). Это распаковка DEB и запуск приложения, не проверка установки/удаления через системный package manager.

Все 2208 файлов DEB совпадают с соответствующими файлами TAR по содержимому/режимам/ссылкам; TAR дополнительно содержит ровно четыре известных служебных dotfile. Первоначальная строгая проверка равенства сохранила FAIL на этой ожидаемой разнице. При сравнении со старым staging единственное отличие workbench bundle — точная дата продукта из другого source commit; остальные байты совпадают. Новый DEB проверен повторно самостоятельно. Побитовая воспроизводимость независимых сборок не заявляется.

Устранены: загрузка ripgrep с проверенными archive/binary SHA, повторное применение native storage patch, зависимость упаковки от не поставляемого tunnel CLI и несовпадение эталона ELF-зависимостей. Строгая проверка списка библиотек сохранена. Подтверждённый список требует libc6 >= 2.29 и libstdc++6; поддержки старых дистрибутивов не заявляем. Номер DEB 1.148.0 отражает основу Code-OSS, продуктовая версия 0.1.4 записана в manifest.

Предшествующий build 182000 и продолжения 185501/185859/190059 завершились FAIL, успешное продолжение 190206 сохранено отдельно от последующей полной чистой сборки 190941. Linux source tests для того же d249b08: 70 PASS, один Windows-only ACL skip; журнал — в [продолжении 190206](../evidence/linux-package-resume-20261202-190206/build-stdout.log).

Остаются Ubuntu 24.04 GNOME/Wayland, полный UI/файловый/аварийный/сетевой прогон Linux, блокировка keyring с проверкой перехода к сеансовому ключу, системная установка/обновление, macOS и настоящий удалённый CI. Общая техническая матрица: **20 PASS / 0 FAIL / 36 BLOCKED**; это не означает отсутствие всех возможных дефектов. Три критерия подписанного выпуска также BLOCKED. Пакеты без подписи по решению пользователя.

> Исторические результаты ниже сохранены. Последующие исправления и проверки: [Mango IDE 0.1.4](READINESS_0.1.4_2026-12-02.md). Потеря черновика и отсутствие реализации Linux SecretStorage исправлены; границы нативной приёмки указаны в новом отчёте.

# Linux: сборка и границы проверки — 2 декабря 2026

Текущий запуск Mango 0.1.3: `linux-container-build-20261202-172711`, исходный commit `87bb9b5794d139a9113c0eca4fd83401b37bf0fa`, статус **FAIL: exit 1, OOMKilled=false**. Установка @vscode/ripgrep 1.17.1 остановилась после повторных HTTP 403 от api.github.com; до новой упаковки этот запуск не дошёл. Новый чистый checkout `source-013f` использует обычную upstream OSS-конфигурацию Linux без поля quality и предварительной генерации Node compile cache. Предыдущий запуск `170909` сохранён как **FAIL, exit 1, без OOM** из-за невозможности запустить sandbox внутри Docker. Готовые DEB/TAR.GZ пока не подтверждены.

## Изоляция и входные данные

Отдельный контейнер Ubuntu 24.04 x64 ограничен **4 CPU и 10 GiB RAM**. Это увеличенная квота нового контейнера после OOM в прежнем лимите 6 GiB; системные настройки Docker не менялись. Нет privileged, host namespace, Docker socket или подключения домашнего каталога пользователя. Входные материалы подключены только для чтения, рабочие файлы находятся в отдельном Docker volume. Профиль процессов: NODE_OPTIONS задаёт heap 4096 MiB по умолчанию (upstream gulp дополнительно запускает собственный процесс с явным --max-old-space-size=8192), Go `GOMEMLIMIT=2048MiB`, `GOGC=50`, `GOMAXPROCS=2`.

- Официальный базовый образ `ubuntu:24.04`: `sha256:261d8cb462e9e7dba34577fd5e443220b1d9cc650157958bbab4523a5c5124e2`.
- Подготовленный локальный образ с инструментами и кешем загрузок: `sha256:cd2327b15db241a926c5be2041b7e59c6cb4d4eb71526cef9af347b6d5a78488`. Перечень установленных OS-пакетов сохранён в доказательствах запуска `153131`.
- Node 24.22.1 Linux x64, SHA-256 архива `6c172a9ab6718f7b801fb5a7bd486af2ee5e32758086a04b84fcce2aa77095e6`.
- Code-OSS commit `661626d0e72f97806550790a98fb87116c9db825`, SHA-256 архива `a47f9b00c782dd5a15a9e4f2c0a899bf25160179edbfe8302c0bf84eb914958c`.
- pnpm 12.16.0 и Electron 43.8.10; Windows `node_modules` не используются. Каждый полный повтор создаёт новый checkout; повторно используется Linux content/download cache той же ABI. Текущий каталог — `source-013f`.

Linux source commit отличается от Windows `8cadeb8` POSIX-подготовкой `node-gyp` в `scripts/build-native.cjs` (локальная shim использует закреплённый node-gyp из pnpm) и Linux-конфигурацией поставки `87bb9b5`. На Linux поле product.quality отсутствует: upstream `shouldGenerateNodeCompileCache` штатно пропускает предварительную генерацию кеша. DEB не требует quality; runtime sandbox и проверки приложения не меняются. Manifest явно содержит `compileCacheGenerated:false` и `compileCachePolicy:upstream-oss-no-precompile`; упаковка отвергает неожиданный непустой cache. Браузеры Playwright для неиспользуемых upstream dev tests не скачиваются (`PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1`).

Регрессия `node scripts/check-brand-platform.cjs` сравнивает полную product identity со snapshot `968bb1b`: Windows/macOS побайтно неизменны, Linux отличается только отсутствием quality. Версия Mango и исходники расширения/ядра не менялись. Отсутствие startup cache может влиять на время первого запуска; нативная производительность ещё не измерена.

Команды: `powershell -File scripts/test-linux-container-build.ps1`; сбор результатов: `powershell -File scripts/collect-linux-container-build.ps1 -RunId linux-container-build-20261202-170909`. Конкретные входные хеши, image ID и фактическая квота записаны в `environment.json`. Один успешный прогон сам по себе не доказывает побитовую воспроизводимость пакетов.

## Сохранённые попытки

| Запуск | Результат и причина |
| --- | --- |
| `153054` | FAIL_START: Docker credential helper не найден в PATH дочернего процесса. Исправлен только PATH launcher, системный PATH и хранилища учётных данных не менялись. |
| `153131` | SUPERSEDED, exit 143: исходники 0.1.2 намеренно остановлены до компиляции приложения при переходе на финальные 0.1.3. Инструменты и Linux download cache сохранены. |
| `160200` | FAIL, exit 1: полный набор зависимостей загружен, но POSIX `node-gyp` отсутствовал в PATH. Исправление — commit `968bb1b`. Временные DNS-сбои сохранены отдельно; TLS/DNS/proxy не ослаблялись. |
| `164753` | FAIL, exit 1, **OOMKilled=true**, лимит 6 GiB. Нативные модули и расширения собраны; desktop bundle остановился после убийства esbuild, последующие EPIPE не являются доказательством дефекта синтаксиса исходного JS. |
| `170832` | SUPERSEDED, exit 143: остановлен во время bootstrap после разрешения новой квоты 10 GiB. Успех сборки не заявлен. |
| `170909` | FAIL, exit 1, OOMKilled=false. Новый чистый checkout, квота 10 GiB. Desktop bundle, проверка синтаксиса 17 JS-файлов, native extensions и package-linux-x64 завершились. Следующий этап compile cache остановился на sandbox prerequisite. |
| `172711` | FAIL, exit 1, OOMKilled=false: новый checkout `87bb9b5`; @vscode/ripgrep postinstall получил повторные HTTP 403 от api.github.com. Новая упаковка не началась. |

Полные stdout/stderr и машинные статусы сохраняются в отдельных `evidence/linux-container-build-20261202-<время>/`; неудачные результаты не заменяются успешными.

## Проверки и открытые ограничения

В первом сообщении Electron требовал корректного SUID helper. Отдельный диагностический контейнер `linux-cache-probe-20261202-172200` выставил **только staging-файлу** `chrome-sandbox` владельца root:root и режим 4755, после чего повторил генерацию кеша через Xvfb без сети. Результат снова FAIL: `Failed to move to new namespace ... Operation not permitted`. Доказательства: `cache-probe.json`, `cache-probe-stdout.log`, `cache-probe-stderr.log` в каталоге запуска `170909`. Защита контейнера, seccomp, capabilities и Chromium sandbox не ослаблялись; privileged и `--no-sandbox` не использовались. Требуется среда с рабочими Linux namespaces для штатного Electron build step. Staging не выдаётся за готовый дистрибутив.

Отдельная проверка staging CLI выполнена в контейнере без сети с read-only volume: **PASS**. Вывод `--version`: `1.148.0-dev`, upstream commit `661626d0e72f97806550790a98fb87116c9db825`, `x64`; это версия основы редактора, продукт Mango — 0.1.3. Все ELF-зависимости разрешились в builder. `git diff HEAD` и `git status --porcelain` до записи диагностической inventory были пустыми. Доказательства: `staging-cli.json`, `staging-cli-stdout.log`. Первый CLI-запуск остановился на информационном WSL-вопросе; повтор использовал предусмотренный launcher `DONT_PROMPT_WSL_INSTALL=1`, исходник launcher не менялся.

Staging component inventory: **PASS**, 8400 путей, 0 запрещённых компонентов, 0 ошибок инвентаризации; GitHub/GitHub authentication/Git/Mango сохранены. Файл `staging-components.json`. Это проверка staged-файлов и ASAR, не готового DEB/TAR и не аудит сетевого поведения. После неё единственный дополнительный файл в checkout — generated evidence `evidence/linux-staging-components.json`.

Исходные unit tests ядра и расширения на Linux для `968bb1b`: **65 всего, 64 PASS, 0 FAIL, 1 SKIP**. Пропущен только тест восстановления Windows ACL при удалении файлов. Доказательства: `evidence/linux-container-build-20261202-164753/linux-unit.log` и `linux-unit-result.json`. Это не приёмка графического Linux-приложения.

Отдельный функциональный **FAIL D10 Linux**: `extensions/mango/secret-store.js` разрешает постоянное защищённое хранение только на Windows/macOS. На Linux ключ остаётся только в текущем сеансе. Наличие `libsecret` в сборочном контейнере не реализует и не подтверждает постоянное хранилище приложения. Этот FAIL нельзя заменить BLOCKED или PASS результатом сборки. Потребуется реализация с подтверждённым backend и проверка сохранения, перезапуска и отказа на нативном Linux-стенде. Keyring и политика хранения здесь не менялись.

Контейнер не является Ubuntu 24.04 GNOME/Wayland Desktop. Сборка и CLI-проверки не закрывают нативную проверку интерфейса, рендерера, защищённого хранилища, аппаратных сочетаний клавиш, обновления или реального AI на Linux. Chromium sandbox и защита ОС не отключаются. Пакеты остаются без подписи по решению пользователя. Mac/runner отсутствует; macOS этим запуском не проверяется.
