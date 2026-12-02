# Фактическая приёмка — 2 декабря 2026

Mango IDE **0.1.1**: GitHub и Git сохранены. Из конечных Windows-пакетов исключены Microsoft sign-in, MSAL, Copilot SDK/API/runtime/launchers и Azure Dev Tunnels. Code-OSS, обычный SSH, лицензии, Inno helper и поддержка Microsoft C++ остаются. Собственный помощник Mango сохранён. Исходные зависимости сборки upstream остаются закреплёнными для компиляции, но исключённые компоненты не входят в дистрибутив.

## Конечные Windows-пакеты

| Формат | Размер | Готовность в трёх запусках | Проверки |
|---|---:|---|---|
| `Mango-IDESetup.exe` | 236 122 325 байт | 6032 / 3505 / 3449 мс | 21/21 PASS |
| `Mango-IDE-win32-x64.zip` | 339 212 056 байт | 3957 / 2864 / 2968 мс | 21/21 PASS |

Артефакты: `artifacts/win32-x64/`, включая `SHA256SUMS` и `manifest.json`. Подпись: **NotSigned**. Контрольные суммы проверены; ZIP содержит приложение в корне и пустой `data/`. EXE действительно установлен в отдельный каталог и затем удалён штатным uninstaller с сохранением тестового проекта/профиля.

В каждом из шести запусков проверены: встроенный Mango, применение/Undo, переименование только регистром/Undo, поиск файлов, Git status, активация GitHub и регистрация его провайдера, завершение нативного терминала. Node удалён из PATH, но установлен на машине. Готовность — вход в runner после старта workbench; далее открывается и редактируется настоящий документ. Это не полная ручная оценка интерфейса.

Команда: `scripts/test-windows-package.ps1 -Binary <пакет> -Runs 3 -WithoutHostNode`. [Сводка с хешами](evidence/windows-integrations-validation.json) содержит ссылки на исходные отчёты и снимки проверочных скриптов. Все три component gate — staging, extracted ZIP, installed EXE — PASS. Сканирование охватывает loose files, ASAR, manifests, bin/tools, но не является доказательством удаления каждого текстового упоминания Copilot в Code-OSS.

Полный wrapper завершился успешно, включая desktop/cache, component gate, Inno helper, installer и ZIP. Исходный commit: `59f4d3f5f4c26b6fe3de32bd9d48a8609b71ed99`. В manifest dirty=true из-за формируемых audit/build evidence; продуктовые исходники совпадают с commit. Чистый checkout заново не разворачивался. Старый отчёт [windows-package-validation.json](evidence/windows-package-validation.json) относится к предыдущим сохранённым пакетам.

## Другие проверки

- 39/39 локальных тестов, 0 skipped; semantic TypeScript — PASS.
- 8/8 проверок строгих патчей, графов импорта, недоступности удалённых API без сети, GitHub без Microsoft provider и скрытого ввода PAT — PASS.
- Реальные Docker: TS/Python ошибочные проекты exit1, эталоны exit0; исходные fixtures сохранены. Отмена и восстановление осиротевшего контейнера с сохранением живого соседа — PASS. Доказательства: `evidence/core-docker-1796195354291/`, `core-docker-stop-1796195358404.json`, `docker-startup-recovery-1796195359587.json`.
- Ранее проверены 120-секундный тайм-аут, 8 сценариев dev-host rename/recovery и синтетический секрет dev-расширения; эти результаты не заменяют приёмку vault конечного пакета.

## Зависимости и незавершённая приёмка

В stderr сохраняется сообщение Code-OSS `No default agent contributed` от встроенного chat-сервиса без провайдера. Оно не прервало запуск или проверки; собственный Mango активируется. Это остаётся известным диагностическим дефектом, а не подтверждением полной беспроблемной приёмки.

Аудит исходного upstream workspace содержит 69 advisories, включая исключённые расширения и тестовые workspace. В новых пакетах по имени и версии манифеста подтверждено 25 совпадений с High/Critical advisories (0 Critical); это число advisories, а не число уникальных пакетов. Модули: `zod`, `undici`, `follow-redirects`, `ws`, `tar`. Достижимость уязвимого кода не проверена; эти зависимости требуют отдельного исправления. Сопоставление: [evidence/package-components-portable-20261202.json](evidence/package-components-portable-20261202.json).

Пакеты не подписаны. Настоящие OpenAI-запросы не выполнялись по решению пользователя. Реальный вход в GitHub с аккаунтом не проверялся: проверены активация расширений и тихий поиск сессии без запроса авторизации. Linux/macOS, полная техническая приёмка, обновление N→N+1 и полный сетевой аудит остаются незавершёнными.

`node scripts/acceptance.cjs` проверяет структуру и хеши доказательств; ожидается exit1: **1 PASS / 17 FAIL / 38 BLOCKED**, R01–R03 BLOCKED. Windows D03 закрыт, D04 частичен. Не проверены все пути/байты/аварии, keyboard/Git diff матрица, vault, N→N+1 и native CI. Ubuntu24.04 Desktop и Mac arm64 не предоставлены; Linux keyring не реализован. Сверка неизвестного AI-расхода при аварии может требовать ручного восстановления `.reconcile`, описанного в `packages/core/README.md`.
