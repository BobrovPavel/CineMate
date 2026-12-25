# Architecture notes

Longer notes behind the project map in `CLAUDE.md`. They were moved here from `CLAUDE.md`; the
code and docstrings stay the source of truth.

## Recommendations (`cinemate/recommender/`)

- `matrix.py`: `build_matrix` builds the sparse +1/-1 user x movie matrix; `matrix_from_values`
  builds it from binarized triples.
- `similarity.py`: `find_neighbors` returns cosine top-K neighbours with a `min_overlap` threshold.
- `scoring.py`: `recommend` scores neighbours with shrinkage and a popularity penalty. The
  exponent is `pop_penalty` (default 1.0); it is passed through `recommend_with_strategy`,
  `evaluate`, `tune` and the `--pop-penalty` CLI options.
- `fallback.py`: `popular` picks well-liked popular movies at random from a top pool.
- `strategy.py`: `recommend_with_strategy` returns a `Recommendation` (`items`, `strategy` is
  `collaborative` or `fallback`).
- `explain.py`: `explain` returns an `Explanation` (`liked_by`, `because_of` indices).

## Evaluation (`cinemate/evaluation/`)

- `metrics.py`: `split_ratings` (per-user train/test split), `precision_at_k`, `recall_at_k`,
  `coverage`, `mean_popularity`.
- `runner.py`: `evaluate` compares user-based CF with a deterministic popular baseline
  (`popular_baseline`) and returns `EvaluationResult`.
- `tune.py`: `tune` runs a grid search over `k`, `lam`, `min_overlap`, sorted by precision;
  `format_tune_table` prints it (`cinemate tune`). `cinemate evaluate` downloads MovieLens
  (`cinemate/datasets.py`, `ensure_movielens`, into the gitignored `data/`).

## Database and commands (`cinemate/db/`)

- `session.py`: `make_engine` uses a `StaticPool` for in-memory SQLite so it works across threads.
- `importer.py`: `import_movielens` is idempotent, matches users by `User.external_movielens_id`
  and recomputes `Movie.popularity_score` as the like count (`cinemate import-movielens`).
- `matrix_store.py`: `MatrixStore` is a thread-safe in-memory cache of the ratings matrix
  (`get()`, `invalidate()`).
- `enrich.py`: `enrich_movies` fills `overview`, `poster_path`, `runtime` for movies with a
  `tmdb_id` and no overview (`cinemate enrich-movies`, key from env `TMDB_API_KEY`).
  `movies.release_date` (migration 0030) is filled by `apply_details`/`movie_from_details` and by
  the last pass of `enrich-movies --extended`; `release_date_checked_at` stops repeated requests.
- `russian_names.py`: fills `people.name_ru` (Wikidata, Cyrillic only) and `collections.name_ru`
  (TMDB `ru-RU`) via `cinemate fill-russian-names`. Movies keep `certification_us` and
  `certification_ru`; `certification_for` picks one by page language.
- `cinemate/tmdb.py`: `TmdbClient` takes an injectable `http_get`; `fetch_movie` returns
  `TmdbMovie` or `None` on 404, `TmdbError` otherwise; the key never appears in messages.
- `resolve_database_url` in `cinemate/cli.py`: `--database-url`, then env `DATABASE_URL`, then
  `sqlite:///cinemate.db`.

## API and services

- `create_app(database_url)` keeps the engine and one `MatrixStore` in `app.state`;
  `get_db_session` commits on success and rolls back on exception; `get_current_user` gives 401
  without a valid `cinemate_session` cookie. `cookie_secure` is an option of `create_app`.
- Private routes in `routes.py`: `POST /api/session`, `GET /api/profile`, `GET /api/onboarding`,
  `POST /api/ratings`, `POST /api/seen` (writes return `{ok, rated_count}`; a reaction event is
  logged only when `session_id` is given), `GET /api/recommendations?limit=` (1-50; a new
  `session_id` per call, `impression` events carry the strategy), `GET /api/movies/{id}`.
  `GET /api/health` is open. `cinemate serve --host --port --database-url` runs the app.
- `services/users.py`: `create_session_user`, `get_user_by_token`, `set_rating`, `set_seen_mark`,
  `get_ratings`; flush only, the caller commits.
- `services/recommendations.py`: `get_recommendations` excludes `watched` and `not_interested`
  marks and returns `RecommendedMovie` items with `liked_by`/`because_of`.
- `services/feed_filters.py`: filters of the feed (`type`, `genre`, `max_runtime`, `year_from` of
  `GET /api/recommendations`). The filter becomes a boolean column mask (`allowed`) passed to
  `recommend` / `popular` / the hybrid, so it narrows the candidates *before* the cut to
  `CANDIDATES` / `MAX_FEED`; a list shorter than 10 is topped up with popular movies of the same
  filter. `feed_options` gives the genres and types with at least 10 movies left for the user
  (the `options` of the answer). A new set of filters is a new feed session (a mismatch with the
  snapshot is `409`); `impression` events carry them in `events.filters`.
- `services/metrics.py`: `good_session_rate`, `good_session_rate_by_strategy`,
  `good_session_rate_by_filters` (sessions with and without feed filters), `retention_7d`
  from the `Event` log (`cinemate metrics`).

## Open pages and catalogue

- `services/browse.py`: `CatalogCache` is an in-memory snapshot of the public set with per-pool
  likes and IMDb values, refreshed in the background like `PublicSetCache`; `query_catalog(...,
  cache=)`. The `liked` sort uses the lower Wilson bound of the like share, `imdb` a weighted
  rating (m = 25 000). `liked` is not offered, and is applied as `popular`, when no movie in the
  selection has enough ratings; `/api/public/catalog` returns `sort` and `sorts`. The `new` order
  uses `new_key`: released newest first, year-only after dated movies of that year, unreleased last.
- `services/title_index.py`: search over the whole base (all movies with a TMDB pair, not only the
  public set). `TitleIndex` keeps year, type, poster, release date, IMDb, per-pool Wilson bounds
  and genre/country positions in `numpy` arrays in popularity order (about 30 MB for 640 000
  movies); `TitleIndexCache` rebuilds it in the background every hour (first request waits,
  warm-up at startup on PostgreSQL). `search_titles` is a few vectorised passes, no table scan.
  Without text: movies with a poster, sorted as the catalogue (`liked`, `popular` by default,
  `new`, `imdb`, same rules as `browse.py`). With text: the first `TEXT_MATCH_CAP` = 5000 matches
  of the title search (`search.local_match_ids`, exact / start / rest) narrowed by the filters;
  the order of the title search is kept (`sort` = `relevance`). Routes (session required):
  `GET /api/search/titles` (422 without text and filters, 404 past the last page) and
  `GET /api/search/facets` (genres, years, countries of the whole base). `/api/search` is
  unchanged.
- `services/people.py`: `filmography` (public films via `ix_movie_credits_person_id`, liked-first),
  `is_indexable` (photo and `PERSON_MIN_PUBLIC_MOVIES` = 5 films in one list), `PeopleCache`
  (hourly sitemap list); `GET /api/public/people/{id}`, `GET /api/public/sitemap/people`.
- `services/franchise.py`: `franchise_of` lists public films of the movie's TMDB collection by
  year (`ix_movies_collection_id`), `None` under two films. `GET /api/public/movies/{id}` and
  `GET /api/movies/{id}` carry `franchise`; the public one also `certification` (RU for `ru`,
  else US). `PublicPerson` in the public movie API carries `profile_path`.

## Frontend (`frontend/src/`)

- Pages live in `app/[lang]/` (onboarding, recommendations, profile, movies, people, search...).
  API helpers: `lib/api.ts`; explanations: `lib/explain.ts`; navigation: `components/Nav.tsx`.
- Person page: `app/[lang]/people/[id]/page.tsx` renders `components/people/PersonView.tsx`;
  head, JSON-LD and slug helpers in `lib/publicPerson.ts`; 301 for a missing or wrong name in
  `middleware.ts` via `lib/personRedirect.ts`; `?page=` past 60 films. Movie pages link people
  via `components/people/PersonLink.tsx` (English-name slug, `AppLink` without prefetch, photos
  via `/tmdb/t/p`). `peopleSource` in `lib/sitemap.ts` lists people with an open page.
- Franchise: `components/movie/FranchiseBlock.tsx` (server HTML), JSON-LD `contentRating` and
  `isPartOf`.
- Tests sit next to the files (`*.test.ts`); CI runs lint, typecheck, tests and build.

## Containers

`Dockerfile` and `docker-compose.yml` (PostgreSQL `db` + CLI `app`, password from
`POSTGRES_PASSWORD`) run the CLI in a container; the `postgres` extra is `psycopg[binary]`.
Production setup: `docs/DEPLOY.md`.
