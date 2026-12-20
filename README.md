# Arch Atlas

Локальный интерактивный атлас архитектуры и потоков на [LikeC4](https://likec4.dev): единое рабочее пространство для нескольких проектов, где у каждого репозитория есть своя `.c4`-карта, индекс git-истории (`atlas.json`) и хроника задач (`chronicle/stories/*.md`). Атлас читают люди в браузере и T3 Code Glasshouse, а агент-навык `atlas-explainer` использует его как карту, сверяя с живым кодом.

## Структура

```text
~/arch-atlas/
├── shared/
│   └── spec.c4                  # общие виды элементов (actor, system, container, adapter…), палитра
├── projects/
│   └── <slug>/
│       ├── likec4.config.json   # name, title, include ../../shared, metadata (repo, verified_commit, kb_project, cbm_project)
│       ├── model.c4             # узлы, связи, описания, инварианты
│       ├── views-topology.c4    # статические виды: контекст, контейнеры, границы модулей
│       ├── views-flows.c4       # dynamic view: пошаговые потоки
│       ├── atlas.json           # индекс git-истории (HEAD, коммиты, watched_paths); генерируется index-git.mjs
│       └── chronicle/
│           └── stories/*.md     # истории задач: цель, ограничения, альтернативы, итог
├── scripts/index-git.mjs        # индексатор git-истории (bun scripts/index-git.mjs --all | --project <slug>)
├── likec4.customization.tsx     # UI-кастомизация LikeC4 (панель/тема/интеграция с Glasshouse)
├── package.json                 # likec4 start/validate/build
└── node_modules/
```

- `shared/` — общая спецификация элементов и палитра, подключается из каждого проекта через `include.paths: ["../../shared"]`.
- `projects/<slug>/` — один репозиторий = один LikeC4-проект; маршрут в UI: `/project/<slug>/view/<viewId>/`, стартовый вид — `index`.
- `chronicle/` — человеческая память о том, *почему* задача сделана именно так (ADR-подобные истории, отвергнутые варианты). Живой код — истина, хроника — замысел.

## CLI `arch-atlas`

Скрипт: `~/.local/bin/arch-atlas`. Состояние сервера: `~/.cache/arch-atlas/` (`server.pid`, `server.log`). Порт по умолчанию `5199`, слушает только `127.0.0.1`.

| Команда | Что делает |
| --- | --- |
| `arch-atlas start [--port 5199]` | Идемпотентно запускает сервер. Если `http://127.0.0.1:5199/` уже отвечает HTTP 200 — печатает статус и URL и выходит, не создавая дубль. Иначе запускает `bun scripts/index-git.mjs --all` (если скрипт есть), затем `likec4 start --listen 127.0.0.1 --port 5199`, пишет PID в `server.pid`, лог в `server.log`, ждёт до 20 с готовности и печатает URL. |
| `arch-atlas stop` | Идемпотентно останавливает отслеживаемый PID и/или likec4-слушатель на порту (чужие процессы не трогает), удаляет `server.pid`. Если уже остановлено — выходит с кодом 0. |
| `arch-atlas status` | Печатает `running`/`stopped`, URL, порт, PID, пути к логу/кэшу и проекты из `projects/*/atlas.json` (или пометку, что проект не проиндексирован). Ничего не меняет. |
| `arch-atlas index [project]` | Переиндексирует git-историю: `bun scripts/index-git.mjs --project <project>` или `--all`, если проект не указан. |
| `arch-atlas validate` | `bunx likec4 validate --layout` в `~/arch-atlas`: синтаксис, семантика и drift layout. |
| `arch-atlas open [project]` | При необходимости запускает сервер (`start`) и открывает в браузере `http://127.0.0.1:5199/project/<project>/view/index/` либо корень `http://127.0.0.1:5199/`. |
| `arch-atlas help` | Краткая справка. |

Переменные окружения: `ARCH_ATLAS_PORT` (по умолчанию `5199`), `ARCH_ATLAS_DIR` (`~/arch-atlas`), `ARCH_ATLAS_CACHE_DIR` (`~/.cache/arch-atlas`).

Типичный цикл:

```bash
arch-atlas start            # поднять атлас (или убедиться, что он уже работает)
arch-atlas status           # PID, URL, какие проекты проиндексированы
arch-atlas open car         # открыть проект car в браузере
arch-atlas index car        # обновить atlas.json после коммитов
arch-atlas validate         # проверить .c4-модели перед коммитом
```

## Как подключается T3 Code Glasshouse

- Glasshouse открывает Atlas во встроенном iframe-диалоге «Atlas». Базовый URL по умолчанию — `http://127.0.0.1:5199` (разрешены только loopback-адреса); при необходимости он хранится в `localStorage` под ключом `glasshouse:atlas-url:v1`.
- Slug проекта берётся из индекса стеков (Coding Stack) или из имени корня проекта; если slug не определён — открывается корень `http://127.0.0.1:5199/`. Для проекта открывается `http://127.0.0.1:5199/project/<slug>/view/index/`. Если сервер не отвечает, панель показывает «Waiting for Atlas. Start it with `arch-atlas start`».
- Страница Atlas и Glasshouse обмениваются сообщениями через `postMessage` по протоколу `arch-atlas:v1` (только loopback-origin):
  - Atlas → Glasshouse: `atlas:ready` (проект и текущий `viewId`), `atlas:selection` (выбранный `nodeId`/`taskId`) и `atlas:ask` (контекст вопроса: `project`, `projectRoot`, `cbmProject`, `view`, `node`, `task`, `watchedPaths`, `kbRefs`, `commits`, `question`);
  - Glasshouse → Atlas: `host:navigate` (перейти к виду/узлу/задаче), `host:ping`.
- На `atlas:ask` Glasshouse создаёт новый черновик треда в группе `atlas-<slug>` с промптом, который активирует навык `atlas-explainer`, просит отвечать по-русски строго в режиме чтения и передаёт указатели Atlas как JSON. Агент сверяет карту с живым кодом через `codebase-memory-mcp`, `git` и KB (`kb_*`).
- Навык-объяснитель лежит в `~/.agents/skills/atlas-explainer/SKILL.md`; сервер Atlas и Glasshouse независимы — Glasshouse лишь встраивает страницу `http://127.0.0.1:5199` и общается с ней сообщениями.

## Как добавить второй репозиторий

1. Создайте папку проекта (slug — латиница в нижнем регистре, цифры, `_`, `-`; совпадает с именем каталога и маршрутом `/project/<slug>/`):

   ```bash
   mkdir -p ~/arch-atlas/projects/<slug>/chronicle/stories
   ```

2. Добавьте `~/arch-atlas/projects/<slug>/likec4.config.json` по образцу `projects/car/likec4.config.json`:

   ```json
   {
     "$schema": "https://likec4.dev/schemas/config.json",
     "name": "<slug>",
     "title": "Человеческое название проекта",
     "include": { "paths": ["../../shared"] },
     "metadata": {
       "repo": "/абсолютный/путь/к/репозиторию",
       "verified_commit": "<короткий SHA, с которым сверена карта>",
       "kb_project": "kb://projects/<slug>",
       "cbm_project": "<имя проекта в codebase-memory-mcp>"
     }
   }
   ```

3. Опишите модель и виды, переиспользуя виды элементов из `shared/spec.c4`:
   - `model.c4` — акторы, система, контейнеры, адаптеры, внешние зависимости, связи и инварианты;
   - `views-topology.c4` — вид `index` (контекст) и статические виды контейнеров/границ;
   - `views-flows.c4` — `dynamic view` для ключевых потоков (по шагам, с заметками).

4. (Необязательно) Добавьте истории задач в `chronicle/stories/*.md`: цель, ограничения, отвергнутые альтернативы, коммиты/PR, затронутые пути.

5. Проиндексируйте git-историю и проверьте модели:

   ```bash
   arch-atlas index <slug>
   arch-atlas validate
   arch-atlas status
   arch-atlas open <slug>     # http://127.0.0.1:5199/project/<slug>/view/index/
   ```

6. Если Glasshouse должен находить проект по slug стека, убедитесь, что slug в индексе Coding Stack совпадает с именем каталога `projects/<slug>` (иначе используется имя корня репозитория). После существенных изменений кода обновляйте `atlas.json` командой `arch-atlas index <slug>` и при необходимости `verified_commit` в `likec4.config.json`.
