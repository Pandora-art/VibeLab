# Сторонние компоненты и сервисы VibeLab

VibeLab использует следующие открытые компоненты и внешние сервисы. VibeLab не связан с их авторами и операторами, кроме использования публичных API и библиотек.

## Electron

Electron runtime распространяется по лицензии MIT. Текст лицензии находится рядом с `VibeLab.exe` в файлах `LICENSE` и `LICENSES.chromium.html`. Copyright OpenJS Foundation и участники Electron.

## Шрифты

В `app/web/fonts` включены локальные WOFF2-файлы для кириллицы и латиницы:

- **Unbounded** — SIL Open Font License 1.1, текст: `licenses/OFL-Unbounded.txt`;
- **Onest** — SIL Open Font License 1.1, текст: `licenses/OFL-Onest.txt`;
- **JetBrains Mono** — SIL Open Font License 1.1, текст: `licenses/OFL-JetBrainsMono.txt`.

Файлы получены через Google Fonts CSS и используются локально. Приложение не загружает шрифты из сети во время работы.

## Phosphor Icons

SVG-иконки из набора **Phosphor Icons** (regular), лицензия MIT. Текст: `licenses/Phosphor-Icons-LICENSE.txt`. Иконки объединены в локальный спрайт `app/web/icons/sprite.svg`.

## AI Horde

Публичный бесплатный сервис AI Horde (Haidra) — https://aihorde.net. VibeLab использует анонимный ключ `0000000000` и модели `koboldcpp/Apertus-v1.5-8B` и `koboldcpp/gemma-4-E4B-it` через OpenAI-совместимый chat front `https://oai.aihorde.net/v1`. AI Horde — сеть добровольных вычислителей; анонимные запросы имеют ограничения и не гарантируют доступность. Условия сервиса: https://aihorde.net.

## Pollinations Classic API

Запасной бесплатный канал `https://text.pollinations.ai/openai` с моделью `openai`. Сервис не требует пользовательского ключа, но имеет собственные лимиты и может менять модели и правила. Документация: https://github.com/pollinations/pollinations/blob/master/APIDOCS.md.

## TokenRouter

Опциональный платный OpenAI-совместимый шлюз https://api.tokenrouter.com/v1. Пользователь сам создаёт ключ и принимает условия TokenRouter. VibeLab не является партнёром TokenRouter и не оплачивает запросы пользователя.

## Node.js

Локальное ядро использует встроенные модули Node.js, поставляемые внутри Electron runtime. Отдельная установка Node.js пользователю не требуется.

## Инструменты сборки

- **rcedit** (`scripts/tools/rcedit-x64.exe`) — MIT License, electron-userland/rcedit; используется только при сборке для установки иконки и метаданных `VibeLab.exe`.
- **@electron/asar** — MIT License; используется только при сборке для упаковки `resources/app.asar`. Зависимости перечислены в `.buildtools/package.json` и не входят в устанавливаемое приложение.
- **NSIS**, **7-Zip** и **pnpm/npm** используются только на машине сборщика и не распространяются вместе с VibeLab.

## Изображения и иконка

Иконка VibeLab и SVG-знак созданы для этого проекта. Сторонние изображения в поставку не входят.
