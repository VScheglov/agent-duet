<p align="center"><img src="assets/banner.svg" alt="DiffTwice. Claude говорит «исправлено». Codex проверяет." width="830"></p>

<h3 align="center">Claude отметил исправленными 286 правок. Codex вернул 93.</h3>

<p align="center">
DiffTwice работает внутри Claude Code. Codex или agy (Antigravity CLI от Google) проверяет твои изменения.
Claude исправляет замечание или спорит, а ревьюер проверяет каждое исправление.
Если они не договорились, на двух кнопках написано, к чему приведёт каждый вариант.
</p>

<p align="center">
  <a href="https://github.com/VScheglov/difftwice/actions/workflows/tests.yml"><img src="https://github.com/VScheglov/difftwice/actions/workflows/tests.yml/badge.svg?branch=main" alt="тесты"></a>
  <a href="CHANGELOG.md"><img src="https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fraw.githubusercontent.com%2FVScheglov%2Fdifftwice%2Fmain%2F.claude-plugin%2Fplugin.json&query=%24.version&label=version&color=1f6feb" alt="версия"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue.svg" alt="лицензия MIT"></a>
  <img src="https://img.shields.io/badge/platform-macOS%20%7C%20Linux-lightgrey.svg" alt="macOS и Linux">
</p>

<p align="center"><a href="README.md">English</a> · <b>Русский</b> · <a href="README.zh-CN.md">简体中文</a></p>

<p align="center"><a href="#попробуй"><b>Попробуй демо</b></a> · Второй аккаунт и токены не нужны</p>

<p align="center"><img src="assets/review.ru.svg" alt="Claude отметил правку, Codex запустил тест и вернул её, вторая правка прошла. Если они не договорились, ты выбираешь одну из двух кнопок." width="760"></p>

**Числа** взяты из 22 ревью самого автора. [Как они посчитаны](docs/guide.ru.md#откуда-286-и-93). Три возвращённые правки запустили ещё раз, и [все три действительно не работали](docs/guide.ru.md#правда-ли-возвращённые-правки-не-работали).

## Попробуй

Установи плагин в Claude Code 2.1.326 или новее. Если доверяешь этому источнику, ответь `y`. Чтобы попробовать в одном проекте, установи плагин в его папке и выбери **Install for you, in this repo only**.

```
/plugin install difftwice --marketplace VScheglov/difftwice
```

**Install for you** включает плагин во всех твоих проектах, **Install for all collaborators** меняет общие настройки проекта. Права плагина от этого выбора не зависят. В приложении Claude [другой порядок установки](docs/configuration.ru.md#как-ставится). Если команды нет, выполни `/reload-plugins`.

Демо работает на учебных данных и не обращается к моделям.

```
/difftwice demo
```

<p align="center"><img src="assets/decision-card.ru.svg" alt="Какой телефон оставить для anna@example.com? Взять из CSV или сохранить старый." width="560"></p>

Нажми `1` или `2`, потом `3`: увидишь, как упавший тест прошёл после исправления. Для выхода из демо введи `/difftwice`.

**Для настоящего ревью** нужны macOS или Linux, Git, Node.js 22+ и один ревьюер, в котором выполнен вход: Codex CLI с [подпиской ChatGPT, в которую он входит, или ключом API](https://developers.openai.com/codex/pricing/) либо agy. Он входит в [бесплатный план Google](https://antigravity.google/docs/plans/) с недельным лимитом.

Проверь настройки.

```
/difftwice doctor
```

**Claude может менять твои файлы.** Ревьюер отправляет код и запросы своему провайдеру и, если позволяют права, тоже может править файлы. В ревью попадают и новые файлы, если Git их не игнорирует. Расходуются лимиты обоих агентов. Для начала возьми изменения, которые можно отправлять, или [маленький учебный проект](docs/guide.ru.md#маленький-проект-для-первого-ревью).

Отдай Codex на ревью изменения, которые ещё не вошли в коммит.

```
/difftwice:run code
```

Или отдай их agy.

```
/difftwice:run code --engine agy
```

`/difftwice` показывает ход работы, `/difftwice stop` останавливает раунд. С [уровнем medium](docs/engines.ru.md#как-выбрать-модель) быстрее.

Перед коммитом сверь то, что подготовлено, с тем, что одобрено.

```
/difftwice verify
```

Во время ревью кода плагин блокирует commit, push и stash от Claude в этой папке, самое большее 12 часов после последнего обновления ревью. Сам ты можешь делать коммиты. [Скрипты и алиасы Git защита может пропустить](docs/pane.ru.md#защита-от-коммитов).

## Три способа использования

| Режим | Что происходит |
|---|---|
| [Ревью](docs/guide.ru.md#использование) | Движок и Claude разбирают замечания к изменениям (`code`), плану (`plan`) или файлам (`file`). Замечания Medium и Low могут остаться открытыми и после одобрения, они попадут в отчёт. |
| [Build](docs/guide.ru.md#режим-build-движок-пишет-claude-ревьюит) | Движок реализует спецификацию в отдельном worktree, Claude проверяет. |
| [Audit](docs/guide.ru.md#режим-audit) | Ты получаешь разовый отчёт с доказательствами. |

**Хватает одного прохода?** Тогда проще [плагин Codex от OpenAI](https://github.com/openai/codex-plugin-cc). DiffTwice нужен для того, что идёт дальше: у каждого замечания свой номер, и тот же разговор с Codex сверяет с ним каждое исправление.

## Почему результату можно доверять

- **Утверждения проверяются.** Скрипт сверяет заявленные результаты тестов с журналом команд, а цитаты с файлами.
- **Твои слова остаются ориентиром.** Запрос передаётся дословно. Если кто-то сузил задачу, решение за тобой.
- **Ограничения известны.** Codex работает с твоими настройками песочницы, поэтому может получить право менять файлы. agy не гарантирует режим «только чтение». Защита от коммитов не заменяет песочницу. См. [Безопасность](docs/security.ru.md).
- **Код и промпты уходят поставщику модели, которого ты выбрал, через его CLI.** Ревьюеру доступны твои MCP-серверы и веб-поиск. Плагин в сеть не ходит и телеметрию не собирает.
- **Тесты.** Перед каждым выпуском на Linux и macOS проходит больше 2 000 тестов.

## Подробнее

[Руководство](docs/guide.ru.md) · [Панель](docs/pane.ru.md) · [Проверки](docs/verification.ru.md) · [Движки](docs/engines.ru.md) · [Настройка](docs/configuration.ru.md) · [Безопасность](docs/security.ru.md) · [Неполадки](docs/troubleshooting.ru.md) · [Разработка](docs/development.ru.md) · [CHANGELOG.md](CHANGELOG.md) · [SECURITY.md](SECURITY.md) · [MIT](LICENSE)

**Благодарности.** Промпт ревью и схема ответа частично взяты из [плагина Codex от OpenAI](https://github.com/openai/codex-plugin-cc) (Apache-2.0). [Подробнее](docs/development.ru.md#благодарности). Раньше плагин назывался agent-duet: [как перейти](docs/configuration.ru.md#переход-с-agent-duet).
