<p align="center"><img src="assets/banner.svg" alt="difftwice: вторая модель проверяет работу Claude, замечание за замечанием" width="830"></p>

<h3 align="center">Claude исправляет. Codex перепроверяет. Ты решаешь только то, о чём они не договорились.</h3>

<p align="center">
Codex или agy проверяет твои изменения прямо в Claude Code. Claude исправляет замечание
или спорит с доказательствами, а ревьюер проверяет каждое исправление.
Если они не договорились, на кнопках написано, к чему приведёт каждый вариант.
</p>

<p align="center">
  <a href="https://github.com/VScheglov/difftwice/actions/workflows/tests.yml"><img src="https://github.com/VScheglov/difftwice/actions/workflows/tests.yml/badge.svg?branch=main" alt="тесты"></a>
  <a href="CHANGELOG.md"><img src="https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fraw.githubusercontent.com%2FVScheglov%2Fdifftwice%2Fmain%2F.claude-plugin%2Fplugin.json&query=%24.version&label=version&color=1f6feb" alt="версия"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue.svg" alt="лицензия MIT"></a>
  <img src="https://img.shields.io/badge/platform-macOS%20%7C%20Linux-lightgrey.svg" alt="macOS и Linux">
</p>

<p align="center"><a href="README.md">English</a> · <b>Русский</b> · <a href="README.zh-CN.md">简体中文</a></p>

<p align="center"><img src="assets/review.ru.svg" alt="Claude говорит «исправлено». Codex снова запускает тест и возвращает правку. Перед коммитом /difftwice verify называет файл, который не подготовили." width="760"></p>

**Плагин помогает собирать сам себя.** В [одной настоящей сборке](docs/guide.ru.md#настоящая-сборка-плагин-работает-над-собой) код писал Codex, проверял Claude, а открытых замечаний было 8&nbsp;→&nbsp;3&nbsp;→&nbsp;0. Самое серьёзное оказалось ошибкой самого Claude, а аудит после выпуска нашёл то, что пропустили обе модели.

## Попробуй

Установи плагин в Claude Code.

```
/plugin install difftwice --marketplace VScheglov/difftwice
```

Выбери номер телефона в демо. Второй аккаунт не нужен, токены не расходуются.

```
/difftwice demo
```

<p align="center"><img src="assets/decision-card.ru.svg" alt="Какой телефон оставить для anna@example.com? Взять из CSV или сохранить старый." width="560"></p>

Выбери вариант мышью или нажми `1` или `2`, потом раскрой C1: там тест упал, а после исправления прошёл. Для выхода из демо введи `/difftwice`.

Для настоящего ревью нужны macOS или Linux, Claude Code 2.1.300+, Node.js 22+ и git. Войди в Codex CLI или agy.

Проверь настройки.

```
/difftwice doctor
```

Запусти ревью изменений, которые ещё не вошли в коммит.

```
/difftwice:run code
```

Ревью идёт на модели, которая стоит у тебя в Codex или agy по умолчанию. Нужна другая — [скажи Claude](docs/engines.ru.md#как-выбрать-модель).

Перед коммитом сверь то, что подготовлено, с тем, что одобрено.

```
/difftwice verify
```

Во время ревью кода плагин не даёт Claude делать в этой папке commit, push и stash. Сам ты можешь. Защита действует до 12 часов после последнего обновления ревью.

## Три способа использования

| Режим | Что происходит |
|---|---|
| [Ревью](docs/guide.ru.md#использование) | Движок и Claude разбирают замечания к изменениям (`code`), плану (`plan`) или файлам (`file`). Замечания Medium и Low могут остаться открытыми и после одобрения, они попадут в отчёт. |
| [Build](docs/guide.ru.md#режим-build-движок-пишет-claude-ревьюит) | Движок реализует спецификацию в отдельном worktree, Claude проверяет. |
| [Audit](docs/guide.ru.md#режим-audit-движок-проверяет-ничего-не-меняя) | Ты получаешь разовый отчёт с доказательствами без изменения файлов. |

## Почему результату можно доверять

- **Утверждения проверяются.** Раннер сверяет заявленные результаты тестов с журналом команд, а цитаты с файлами. Сборка коммитит только то, что одобрил Claude, если ты сам не попросишь закончить её без ревью.
- **Твои слова остаются ориентиром.** Запрос передаётся дословно. Если кто-то сузил задачу, решение за тобой.
- **Ограничения известны.** Codex работает с твоими настройками песочницы, поэтому может получить право менять файлы. Если для проекта их нет, сборка сама просит доступ на запись. agy не гарантирует режим «только чтение». Запись через MCP запрещена только в промпте. Защита от коммитов не заменяет песочницу. См. [Безопасность](docs/security.ru.md).
- **Код и промпты уходят поставщику модели, которого ты выбрал, через его CLI.** Ревьюеру доступны MCP-серверы, которые ты там настроил, и веб-поиск: в Codex он включён по умолчанию. Сам плагин в сеть не ходит и телеметрию не собирает. Сессии хранятся в обычных файлах на твоём диске.
- **Тесты и аудит.** Больше 2 000 автотестов запускаются на Linux при каждом пуше и на macOS перед каждым выпуском. В [истории изменений](CHANGELOG.md) описаны аудиты, которые автор провёл с Codex и agy.

## Подробнее

[Руководство](docs/guide.ru.md) · [Панель](docs/pane.ru.md) · [Проверки](docs/verification.ru.md) · [Движки](docs/engines.ru.md) · [Настройка](docs/configuration.ru.md) · [Безопасность](docs/security.ru.md) · [Неполадки](docs/troubleshooting.ru.md) · [Разработка](docs/development.ru.md) · [CHANGELOG.md](CHANGELOG.md) · [SECURITY.md](SECURITY.md) · [MIT](LICENSE)

**Благодарности.** Промпт ревью и схема ответа частично взяты из [плагина Codex от OpenAI](https://github.com/openai/codex-plugin-cc) (Apache-2.0). [Подробнее](docs/development.ru.md#благодарности)
