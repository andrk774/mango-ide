# Исправление зависимостей Code-OSS — 2 декабря 2026

Обновлены зависимости, для которых предыдущий аудит обнаружил совпадения в Windows-пакете или в поставляемых расширениях. Версии закреплены в `pnpm-workspace.yaml`; полный обновлённый lock хранится как проверяемый overlay. Исходный pin Code-OSS не изменён.

| Пакет | Закреплённая версия |
|---|---|
| zod 4 и zod для sandbox-runtime | 4.6.6 |
| tar | 8.0.2 |
| undici | 7.30.1 |
| follow-redirects | 1.16.2 |
| ws 8 / ws 7 | 8.23.0 / 7.5.14 |
| image-size в Emmet | 2.0.3 |
| markdown-it 14 | 14.3.3 |
| @anthropic-ai/sdk | 0.91.1 |
| ip-address | 10.7.4 |
| katex | 0.18.2 |
| dompurify | 3.4.17 |
| minimatch в CSS/HTML/JSON language client | 11.0.8 |

Emmet переведён на `imageSizeFromFile()` и доступные типы image-size 2. Для sandbox-runtime обновлён только его zod; старые zod в исключённом Copilot не подменяются глобально. `uuid@3.4.0` — единственный оставшийся путь из Dev Tunnels в закреплённом production-графе — исключается из упаковки как неиспользуемая дочерняя зависимость удалённого компонента. Другие версии uuid, в том числе используемая deviceid, сохраняются.

Проверены registry integrity и наличие исправленных версий. Для `tar@8.0.2`, опубликованного 28 ноября, добавлено точечное исключение семидневной задержки pnpm: только эта точная версия, с SHA-512 в lock. Общая задержка для остальных зависимостей сохранена.

Ссылки на первичные записи исправлений: [Zod](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5), [tar](https://github.com/advisories/GHSA-7c32-79xj-j3jp), [image-size](https://github.com/advisories/GHSA-w3rx-r6r6-pgpr), [ws](https://github.com/advisories/GHSA-37g9-w4hg-h9qr), [Anthropic SDK](https://github.com/advisories/GHSA-p7fg-763f-g4gf), [KaTeX](https://github.com/advisories/GHSA-238p-pmpm-9mq7), [minimatch](https://github.com/advisories/GHSA-c859-jr93-m5j4). Полные ссылки по всем находкам сохранены в исходном и повторном audit JSON.

Проверки исходников:

- `pnpm install --frozen-lockfile --ignore-scripts --prefer-offline` — PASS. Полные native lifecycle scripts выполняет последующая штатная сборка.
- Code-OSS semantic `typecheck-client` и Emmet `tsconfig.json --noEmit` — PASS.
- `node scripts/check-dependency-remediation.cjs` — 11 групп PASS: tar round-trip и отказ обхода пути; восемь решений схемы sandbox до/после zod; PNG и malformed ICNS; Markdown; DOMPurify и KaTeX; IP и glob; synthetic-only Anthropic transport; HTTP/redirect и ws; атомарный отказ неправильного overlay и идемпотентность.
- Строгое применение патча повторено дважды. Overlay принимает только SHA-256 исходного или подготовленного lock; все проверки выполняются до записи. LF зафиксирован в `.gitattributes`.

Повторный production workspace audit содержит 4 Low, 18 Moderate, 7 High и 2 Critical. Все оставшиеся пути относятся к исключённым Copilot/Microsoft authentication, selfhost/test workspace, кроме удаляемого из упаковки uuid 3. Эти числа нельзя выдавать за число уязвимостей конечного приложения.

Для окончательной сборки 0.1.2 выполнена проверка staging, распакованного ZIP и установленного EXE:

```text
node scripts/check-packaged-dependency-audit.cjs --app <распакованный или установленный пакет> --audit evidence/upstream-production-audit-remediated-20261202.json --out <отчёт.json>
```

Проверка охватывает все уровни важности, имена/версии пакетных манифестов и пути зависимостей поставляемых расширений. Старый реальный пакет правильно отклонён: 42 advisory-совпадения/кандидата. Это число advisory, а не уникальных пакетов. После полной сборки во всех трёх проверках нового пакета — PASS, оставшихся совпадений нет. Отсутствие совпадений не заменяет анализ произвольного встроенного кода или полный аудит цепочки поставки.

Отчёты конечного пакета: `evidence/dependency-audit-agent-cycle-staging.json`, `evidence/dependency-audit-agent-cycle-portable.json`, `evidence/dependency-audit-agent-cycle-installed.json`. Полная штатная сборка, включая native lifecycle scripts, завершилась успешно: `evidence/native-windows-agent-cycle-build-result.json`.

Доказательства: `evidence/dependency-remediation-checks-20261202.json`, `evidence/dependency-source-validation-20261202.json`, `evidence/upstream-production-audit-remediated-20261202.json`, `evidence/packaged-dependency-audit-before-20261202.json`.

В доступных Windows-хранилищах CurrentUser/My и LocalMachine/My сертификатов Code Signing нет. Чтение метаданных прошло без ошибок; закрытые ключи не извлекались. `evidence/windows-signing-availability-20261202.json`. Пользователь выбрал неподписанную сборку.
