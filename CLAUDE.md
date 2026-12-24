# CLAUDE.md

Guidance for Claude Code (claude.ai/code) in this repository. Details of each area live in
docstrings and `docs/`; `docs/ARCHITECTURE.md` has the longer notes behind the map below.

## Project map

Start reading at the path in each line.

**Recommendations**
- Matrix, neighbours, scoring, fallback, strategy choice: `cinemate/recommender/` (`strategy.py` is the entry point).
- Explanations ("liked by", "because of"): `cinemate/recommender/explain.py`.
- Offline evaluation and grid search (`evaluate`, `tune`): `cinemate/evaluation/`, notes in `docs/EVALUATION.md`.

**Database, migrations, CLI**
- SQLAlchemy 2.0 models and engine: `cinemate/db/models.py`, `cinemate/db/session.py`.
- Alembic migrations: `migrations/versions/`; numbering check in `cinemate/db/migration_graph.py`.
- Imports and enrichment (MovieLens, TMDB, Kinopoisk, Wikidata): `cinemate/db/`, `cinemate/tmdb.py`, `cinemate/movielens.py`.
- Every `cinemate` subcommand: `cinemate/cli.py` (`cinemate --help`).

**API and services**
- FastAPI app factory and dependencies: `cinemate/api/app.py`, `cinemate/api/deps.py`.
- Private routes (cookie session): `cinemate/api/routes.py`; open routes: `cinemate/api/public_routes.py`.
- Login (email, OAuth, passkeys): `cinemate/api/*_routes.py`, `cinemate/services/accounts.py`.
- Framework-independent logic: `cinemate/services/` (users, ratings, recommendations, metrics, events).

**Open pages and catalogue**
- Catalogue snapshot and sorting: `cinemate/services/browse.py`.
- Movie pages, franchises, people, search, sitemaps: `cinemate/services/public_movies.py`, `franchise.py`, `people.py`, `search.py`.

**Frontend**
- Next.js app, pages under `frontend/src/app/[lang]/`: `frontend/README.md`.
- API client and shared logic: `frontend/src/lib/`; components: `frontend/src/components/`; locale routing: `frontend/src/middleware.ts`.
- Design rules: `docs/DESIGN.md`.

**Deploy**
- Server, backups, rollout, migration conflicts: `docs/DEPLOY.md`, `deploy/`.
- Images: `Dockerfile`, `frontend/Dockerfile`, `docker-compose.yml`, `docker-compose.prod.yml`.
- Product goals: `docs/VISION.md`.

## Setup

Python 3.12+. All tooling config lives in `pyproject.toml`; dev dependencies are the `dev` extra.

```
python -m venv .venv
source .venv/bin/activate       # Windows: .venv\Scripts\activate
pip install -e ".[dev]"
cd frontend && npm ci
```

In cloud sessions: if `pytest` or `ruff` is not found, run `pip install -e ".[dev]"` first.

## Commands

```
ruff check .                    # lint (add --fix to autofix)
ruff format .                   # format; CI runs `ruff format --check .`
pytest                          # all tests (testpaths = tests)
pytest tests/test_smoke.py::test_package_imports   # single test
pytest --cov=cinemate --cov-report=term-missing    # what CI runs

cd frontend
npm run lint
npm run typecheck
npm test                        # vitest run
npm run build
```

## CI

`.github/workflows/ci.yml` runs on push to `main` and on PRs:
- `lint` — `ruff check .` and `ruff format --check .` (Python 3.12)
- `test` — pytest with coverage (Python 3.12)
- `frontend` — in `frontend/`: `npm ci`, `npm run lint`, `npm run typecheck`, `npm test`, `npm run build` (Node 22)
- `actionlint` — lints the workflow files
- `images` — PRs only: builds the app, scheduler and frontend images without publishing
- `publish` — push to `main` only, after `lint`, `test`, `frontend`, `actionlint`: pushes the images to GHCR

Before pushing run `ruff check . && ruff format --check . && pytest`, plus the `frontend` commands when `frontend/` changed.

## Conventions

- Ruff: line length 100, target py312, rule sets `E, W, F, I, B, UP, SIM` (import order is enforced by `I`).
- pytest runs with `--strict-markers`: register custom markers in `[tool.pytest.ini_options]` before using them.
- New packages must match `cinemate*` to be picked up by setuptools package discovery.

## Agent workflow

- For tasks from an issue, work in branch `claude/issue-<N>` created from main; for ad-hoc sessions, the session-provided `claude/` branch is fine. Never push to main.
- Before opening a PR, `ruff check . && ruff format --check . && pytest` must pass.
- New logic must be covered by tests.
- PR description: `Closes #<N>`, what changed, how to verify.
- If a task is unclear, ask questions in an issue comment instead of guessing.
- Do not modify `.github/workflows/` unless the issue explicitly asks for it.
- Do not change `CLAUDE.md` unless the task explicitly asks for it. Describe new code in docstrings and `docs/`.
- Migrations: take the number from a fresh `main`. If that number already exists in `main`, renumber the migration as described in `docs/DEPLOY.md`, "Конфликт номеров миграций".
