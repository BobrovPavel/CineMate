import argparse
import csv
import os
import sys
import time
import urllib.error
from collections.abc import Callable, Sequence
from datetime import UTC, date, datetime
from pathlib import Path
from typing import Any

from sqlalchemy import Engine
from sqlalchemy.exc import ArgumentError
from sqlalchemy.orm import Session

from cinemate import __version__
from cinemate.backup import rotate_backups
from cinemate.binarize import Binarizer, MovieLensBinarizer, RelativeMeanBinarizer
from cinemate.config import RecommenderSettings
from cinemate.datasets import (
    DATASET_DIR,
    DATASETS,
    DEFAULT_DATA_DIR,
    ChecksumError,
    ensure_movielens,
)
from cinemate.db.enrich import (
    DEFAULT_CATALOG_STALE_DAYS,
    DEFAULT_STALE_DAYS,
    MAX_STALE_DAYS,
    enrich_movies,
    public_coverage,
)
from cinemate.db.external_ratings import (
    DEFAULT_IMDB_DIR,
    ensure_imdb_ratings,
    import_imdb_ratings,
)
from cinemate.db.importer import import_movielens
from cinemate.db.kinopoisk_find import DEFAULT_MIN_VOTES, find_missing
from cinemate.db.kinopoisk_review import (
    KINDS as REVIEW_KINDS,
)
from cinemate.db.kinopoisk_review import (
    apply_decisions,
    export_review,
)
from cinemate.db.kinopoisk_sync import DEFAULT_MAX_PAGES, sync_kinopoisk_ratings
from cinemate.db.migrations import (
    SchemaNotMigratedError,
    current_revision,
    has_tables,
    stamp_head,
    upgrade_head,
)
from cinemate.db.models import KinopoiskSyncRun
from cinemate.db.ratings_import import import_ratings_csv
from cinemate.db.russian_names import (
    DEFAULT_RETRY_DAYS,
    fill_collection_names,
    fill_people_names,
    names_coverage,
)
from cinemate.db.session import create_all, make_engine
from cinemate.db.sync_catalog import DEFAULT_EXPORT_DIR, CatalogSyncError, sync_catalog
from cinemate.db.sync_changes import ChangesPeriodTooLong, sync_changes
from cinemate.db.watch import DEFAULT_STALE_DAYS as WATCH_STALE_DAYS
from cinemate.db.watch import sync_watch_providers
from cinemate.evaluation.features import movielens_features
from cinemate.evaluation.metrics import split_ratings
from cinemate.evaluation.runner import (
    EvaluationResult,
    MethodMetrics,
    Split,
    established_users_line,
    evaluate_seeds,
    format_metric_cells,
    metric_headers,
    new_users_line,
    parse_seeds,
)
from cinemate.evaluation.similar import evaluate_similar, format_similar_table
from cinemate.evaluation.summary import describe_ratings, format_summary
from cinemate.evaluation.tune import format_tune_table, tune
from cinemate.indexnow import IndexNowError, submit_urls
from cinemate.kinopoisk import DEFAULT_DELAY, MIN_DELAY, KinopoiskClient
from cinemate.movielens import Rating, iter_ratings, parse_ratings
from cinemate.ratings_csv import CSV_MIN_RATINGS, load_ratings
from cinemate.recommender.taste import MovieFeatures
from cinemate.services.metrics import (
    LIKE_ONLY,
    good_session_rate,
    good_session_rate_by_filters,
    good_session_rate_by_strategy,
    metrics_by_variant,
    retention_7d,
    save_prompt_stats,
    want_share,
)
from cinemate.services.public_movies import public_limit
from cinemate.tmdb import (
    BULK_CONSECUTIVE_429,
    DEFAULT_RPS,
    DEFAULT_WORKERS,
    MAX_RPS,
    MAX_WORKERS,
    TmdbClient,
    TmdbError,
)
from cinemate.wikidata import DEFAULT_PATH as WIKIDATA_PATH
from cinemate.wikidata import WikidataError, fetch_mapping, load_mapping, save_mapping

DEFAULT_DATABASE_URL = "sqlite:///cinemate.db"
_DATABASE_URL_HELP = (
    f"SQLAlchemy database URL (default: env DATABASE_URL, else {DEFAULT_DATABASE_URL})"
)


def resolve_database_url(arg: str | None) -> str:
    """Pick the database URL: the argument, then env ``DATABASE_URL``, then the default."""
    return arg or os.environ.get("DATABASE_URL") or DEFAULT_DATABASE_URL


def _open_engine(args: argparse.Namespace) -> Engine | None:
    """Create the engine and schema; on a bad URL print an error without echoing the URL."""
    try:
        engine = make_engine(resolve_database_url(args.database_url))
    except (ArgumentError, ImportError):
        print(f"cinemate {args.command}: error: invalid database URL", file=sys.stderr)
        return None
    create_all(engine)
    return engine


def format_table(result: EvaluationResult, top_n: int = 10) -> str:
    """Render ``result`` as a text table: one row per method (CF and baselines), then users."""
    headers = metric_headers(top_n)
    rows = [("collaborative", result.cf), *result.baselines.items()]

    multi = len(result.seeds) > 1

    def cells(m: MethodMetrics) -> list[str]:
        return format_metric_cells(m, multi)

    name_width = max(len(name) for name, _ in rows)
    widths = [max(len(h), *(len(cells(m)[i]) for _, m in rows)) for i, h in enumerate(headers)]
    lines = [
        " " * name_width
        + "  "
        + "  ".join(h.rjust(w) for h, w in zip(headers, widths, strict=True))
    ]
    for name, metrics in rows:
        line = "  ".join(c.rjust(w) for c, w in zip(cells(metrics), widths, strict=True))
        lines.append(f"{name.ljust(name_width)}  {line}")
    lines.append("")
    lines.append(f"users evaluated: {result.n_users}")
    lines.append(f"seeds: {','.join(map(str, result.seeds))}")
    if result.new_user_ratings is not None:
        lines.append(
            new_users_line(result.new_user_ratings, result.new_user_pick, result.new_user_seen)
        )
    extra = established_users_line(result.user_fraction, result.established_users)
    if extra:
        lines.append(extra)
    return "\n".join(lines)


def parse_values(text: str, cast: Callable[[str], Any]) -> list[Any]:
    """Parse a comma-separated list like ``20,40,80``; raise ``ValueError`` if invalid."""
    parts = [p.strip() for p in text.split(",")]
    try:
        values = [cast(p) for p in parts]
    except ValueError:
        raise ValueError(f"invalid value list: {text!r}") from None
    if not values:
        raise ValueError(f"invalid value list: {text!r}")
    return values


def _stale_days(text: str) -> int:
    try:
        value = int(text)
    except ValueError:
        raise argparse.ArgumentTypeError(f"invalid int value: {text!r}") from None
    if not 1 <= value <= MAX_STALE_DAYS:
        raise argparse.ArgumentTypeError(f"must be between 1 and {MAX_STALE_DAYS}")
    return value


def _non_negative_float(text: str) -> float:
    try:
        value = float(text)
    except ValueError:
        raise argparse.ArgumentTypeError(f"invalid number: {text!r}") from None
    if not value >= 0:
        raise argparse.ArgumentTypeError("must be >= 0")
    return value


def _workers(text: str) -> int:
    try:
        value = int(text)
    except ValueError:
        raise argparse.ArgumentTypeError(f"invalid int value: {text!r}") from None
    if not 1 <= value <= MAX_WORKERS:
        raise argparse.ArgumentTypeError(f"must be between 1 and {MAX_WORKERS}")
    return value


def _rps(text: str) -> float:
    try:
        value = float(text)
    except ValueError:
        raise argparse.ArgumentTypeError(f"invalid number: {text!r}") from None
    if not 0 < value <= MAX_RPS:
        raise argparse.ArgumentTypeError(f"must be above 0 and at most {MAX_RPS}")
    return value


def _add_tmdb_load_args(p: argparse.ArgumentParser) -> None:
    p.add_argument(
        "--workers",
        type=_workers,
        default=DEFAULT_WORKERS,
        help=f"parallel TMDB requests (1..{MAX_WORKERS}, default {DEFAULT_WORKERS})",
    )
    p.add_argument(
        "--rps",
        type=_rps,
        default=DEFAULT_RPS,
        help=f"TMDB requests per second over all workers (up to {MAX_RPS}, default {DEFAULT_RPS})",
    )


def _bulk_client(args: argparse.Namespace, api_key: str) -> TmdbClient:
    """Client for the bulk commands: ``--rps`` and a stop after 5 rate-limit answers in a row."""
    return TmdbClient(
        api_key, requests_per_second=args.rps, max_consecutive_429=BULK_CONSECUTIVE_429
    )


def _iso_date(text: str) -> date:
    try:
        return date.fromisoformat(text)
    except ValueError:
        raise argparse.ArgumentTypeError(f"expected YYYY-MM-DD, got {text!r}") from None


def _positive_int(text: str) -> int:
    value = int(text)
    if value < 1:
        raise argparse.ArgumentTypeError("must be at least 1")
    return value


def _non_negative_int(text: str) -> int:
    value = int(text)
    if value < 0:
        raise argparse.ArgumentTypeError("must be at least 0")
    return value


def _add_dataset_args(p: argparse.ArgumentParser) -> None:
    p.add_argument(
        "--dataset",
        choices=DATASETS,
        default=DATASET_DIR,
        help="MovieLens dataset to download and read (default: %(default)s)",
    )
    p.add_argument(
        "--min-user-ratings",
        type=_non_negative_int,
        default=0,
        help="keep only users with at least N ratings (default: %(default)s)",
    )
    p.add_argument(
        "--max-users",
        type=_positive_int,
        default=None,
        help="keep a random sample (by --seed) of at most N of the eligible users "
        "(default: no limit)",
    )


def _add_source_args(p: argparse.ArgumentParser) -> None:
    _add_dataset_args(p)
    p.add_argument(
        "--source",
        choices=["movielens", "csv"],
        default="movielens",
        help="ratings source: MovieLens (downloaded) or an external ratings CSV "
        "(default: %(default)s)",
    )
    p.add_argument(
        "--ratings-csv",
        type=Path,
        default=None,
        help="with --source csv: path to ratings.csv (user_id, kp_id/tmdb_id/imdb_id, user_rating)",
    )
    p.add_argument(
        "--types",
        default=None,
        help="with --source csv: comma-separated movie types to keep, e.g. Film,TvSeries "
        "(default: all)",
    )
    p.add_argument(
        "--rel-threshold",
        type=float,
        default=None,
        help="with --source csv: a rating at least this far above (below) the user's mean "
        "score is a like (dislike), 0.5 if unset. The mean is computed once per user over "
        "all ratings, test ones included, which biases the result slightly",
    )


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="cinemate")
    parser.add_argument("--version", action="version", version=f"%(prog)s {__version__}")
    sub = parser.add_subparsers(dest="command")
    ev = sub.add_parser("evaluate", help="evaluate CF against the popular baseline on MovieLens")
    ev.add_argument(
        "--data-dir",
        type=Path,
        default=DEFAULT_DATA_DIR,
        help="where MovieLens is stored or downloaded to (default: %(default)s)",
    )
    ev.add_argument(
        "--k",
        type=int,
        default=RecommenderSettings().k,
        help="number of neighbours (default: %(default)s)",
    )
    ev.add_argument(
        "--lambda",
        dest="lam",
        type=float,
        default=RecommenderSettings().lam,
        help="shrinkage strength (default: %(default)s)",
    )
    ev.add_argument(
        "--min-overlap",
        type=int,
        default=RecommenderSettings().min_overlap,
        help="minimum co-rated movies for a neighbour (default: %(default)s)",
    )
    ev.add_argument(
        "--pop-penalty",
        type=float,
        default=RecommenderSettings().pop_penalty,
        help="popularity penalty exponent, 0 disables it (default: %(default)s)",
    )
    ev.add_argument(
        "--sim-power",
        type=float,
        default=RecommenderSettings().sim_power,
        help="neighbour similarity exponent (case amplification), 1 keeps it as is "
        "(default: %(default)s)",
    )
    ev.add_argument(
        "--shrink",
        choices=("count", "mass"),
        default=RecommenderSettings().shrink,
        help="smoothing by the number of neighbours (count, uses --lambda) or by their "
        "similarity sum (mass, uses --mass-lambda) (default: %(default)s)",
    )
    ev.add_argument(
        "--mass-lambda",
        type=float,
        default=RecommenderSettings().mass_lambda,
        help="strength of the mass smoothing (default: %(default)s)",
    )
    ev.add_argument(
        "--significance",
        type=int,
        default=RecommenderSettings().significance,
        help="significance weighting threshold, 0 disables it (default: %(default)s)",
    )
    ev.add_argument(
        "--top-n",
        type=int,
        default=10,
        help="recommendations per user, also the cut-off for precision/recall "
        "(default: %(default)s)",
    )
    ev.add_argument(
        "--seed", type=int, default=0, help="train/test split seed (default: %(default)s)"
    )
    ev.add_argument(
        "--seeds",
        default=None,
        help="comma-separated split seeds, metrics are averaged (mean±std in tables); "
        "default: --seed",
    )
    ev.add_argument(
        "--new-user-ratings",
        type=int,
        default=None,
        help="cold start: evaluate only 'new' users (half of them) keeping N train ratings each",
    )
    ev.add_argument(
        "--new-user-pick",
        choices=["random", "onboarding"],
        default="random",
        help="with --new-user-ratings: which ratings a 'new' user keeps, random ones or the "
        "first ones in onboarding card order (default: %(default)s)",
    )
    ev.add_argument(
        "--new-user-seen",
        choices=["all", "kept"],
        default="all",
        help="with --new-user-ratings: exclude from the lists all train ratings of a 'new' user "
        "or only the ones kept in the matrix, as the site does (default: %(default)s)",
    )
    ev.add_argument(
        "--user-fraction",
        type=float,
        default=1.0,
        help="with --new-user-ratings: keep only this share (0 < F <= 1) of the established "
        "(neighbour) users, random by seed, to see how quality depends on the user base "
        "size (default: %(default)s)",
    )
    ev.add_argument(
        "--blend-full-at",
        default="10,30",
        help="comma-separated hybrid thresholds T (ratings at which the hybrid is fully CF); "
        "each adds a hybrid(T=...) row (default: %(default)s)",
    )
    ev.add_argument(
        "--item-min-overlap",
        type=int,
        default=3,
        help="item_based row: minimum common raters for a non-zero movie similarity "
        "(default: %(default)s)",
    )
    ev.add_argument(
        "--item-lambda",
        type=float,
        default=5.0,
        help="item_based row: shrinkage lambda (default: %(default)s)",
    )
    _add_source_args(ev)
    sim = sub.add_parser(
        "evaluate-similar",
        help="held-out check of the 'liked X, liked these too' lists against plain popular",
    )
    sim.add_argument(
        "--data-dir",
        type=Path,
        default=DEFAULT_DATA_DIR,
        help="where MovieLens is stored or downloaded to (default: %(default)s)",
    )
    sim.add_argument("--movies", type=int, default=50, help="most liked movies to check")
    sim.add_argument("--top-n", type=int, default=10, help="list length (default: %(default)s)")
    sim.add_argument("--min-support", type=int, default=5, help="common likes needed")
    sim.add_argument(
        "--pop-exponent", type=float, default=0.25, help="popularity exponent (0 = none, 1 = lift)"
    )
    sim.add_argument("--seed", type=int, default=0, help="train/test split seed")
    _add_source_args(sim)
    tu = sub.add_parser("tune", help="grid search over K, LAMBDA, MIN_OVERLAP and POP_PENALTY")
    tu.add_argument(
        "--data-dir",
        type=Path,
        default=DEFAULT_DATA_DIR,
        help="where MovieLens is stored or downloaded to (default: %(default)s)",
    )
    tu.add_argument(
        "--k", default="20,40,80", help="comma-separated K values (default: %(default)s)"
    )
    tu.add_argument(
        "--lambda",
        dest="lam",
        default="2,5,10",
        help="comma-separated LAMBDA values (default: %(default)s)",
    )
    tu.add_argument(
        "--min-overlap",
        default="1,2,3",
        help="comma-separated MIN_OVERLAP values (default: %(default)s)",
    )
    tu.add_argument(
        "--pop-penalty",
        default="1",
        help="comma-separated popularity penalty exponents, 0 disables it (default: %(default)s)",
    )
    tu.add_argument(
        "--sim-power",
        default="1,2,2.5,3,3.5",
        help="comma-separated similarity exponents (default: %(default)s)",
    )
    tu.add_argument(
        "--shrink",
        default="mass",
        help="comma-separated smoothing modes, count and/or mass (default: %(default)s)",
    )
    tu.add_argument(
        "--mass-lambda",
        default="0.1,0.25,0.5,1",
        help="comma-separated strengths of the mass smoothing, used with --shrink mass "
        "(default: %(default)s)",
    )
    tu.add_argument(
        "--significance",
        default=str(RecommenderSettings().significance),
        help="comma-separated significance weighting thresholds, 0 disables it "
        "(default: %(default)s)",
    )
    tu.add_argument(
        "--taste-weight",
        default="0,0.25,0.5,1",
        help="comma-separated gamma values of the cf+taste re-ranking, MovieLens source only "
        "(default: %(default)s)",
    )
    tu.add_argument(
        "--taste-interest",
        default="0,0.5",
        help="comma-separated w_i values (weight of the interest term) of cf+taste "
        "(default: %(default)s)",
    )
    tu.add_argument(
        "--top-n",
        type=int,
        default=10,
        help="recommendations per user, also the cut-off for precision/recall "
        "(default: %(default)s)",
    )
    tu.add_argument(
        "--seed", type=int, default=0, help="train/test split seed (default: %(default)s)"
    )
    tu.add_argument(
        "--seeds",
        default=None,
        help="comma-separated split seeds, metrics are averaged (mean±std in tables); "
        "default: --seed",
    )
    tu.add_argument(
        "--new-user-ratings",
        type=int,
        default=None,
        help="cold start: evaluate only 'new' users (half of them) keeping N train ratings each",
    )
    tu.add_argument(
        "--new-user-pick",
        choices=["random", "onboarding"],
        default="random",
        help="with --new-user-ratings: which ratings a 'new' user keeps, random ones or the "
        "first ones in onboarding card order (default: %(default)s)",
    )
    tu.add_argument(
        "--new-user-seen",
        choices=["all", "kept"],
        default="all",
        help="with --new-user-ratings: exclude from the lists all train ratings of a 'new' user "
        "or only the ones kept in the matrix, as the site does (default: %(default)s)",
    )
    tu.add_argument(
        "--user-fraction",
        type=float,
        default=1.0,
        help="with --new-user-ratings: keep only this share (0 < F <= 1) of the established "
        "(neighbour) users, random by seed, to see how quality depends on the user base "
        "size (default: %(default)s)",
    )
    tu.add_argument(
        "--blend-full-at",
        default="10,30",
        help="comma-separated hybrid thresholds T (ratings at which the hybrid is fully CF); "
        "each adds a hybrid(T=...) row (default: %(default)s)",
    )
    _add_source_args(tu)
    imp = sub.add_parser("import-movielens", help="import MovieLens into the database")
    _add_dataset_args(imp)
    imp.add_argument(
        "--seed",
        type=int,
        default=0,
        help="seed of the --max-users sample (default: %(default)s)",
    )
    imp.add_argument(
        "--database-url",
        default=None,
        help=_DATABASE_URL_HELP,
    )
    imp.add_argument(
        "--data-dir",
        type=Path,
        default=DEFAULT_DATA_DIR,
        help="where MovieLens is stored or downloaded to (default: %(default)s)",
    )
    ir = sub.add_parser(
        "import-ratings-csv", help="import movies, users and ratings from a ratings CSV"
    )
    ir.add_argument("--database-url", default=None, help=_DATABASE_URL_HELP)
    ir.add_argument(
        "--file", type=Path, required=True, help="path to ratings.csv (user_rating on a 1-10 scale)"
    )
    ir.add_argument(
        "--types",
        default=None,
        help="comma-separated movie types to keep, e.g. Film,TvSeries (default: all)",
    )
    ir.add_argument(
        "--rel-threshold",
        type=float,
        default=0.5,
        help="a rating at least this far above (below) the user's mean score is a like "
        "(dislike) (default: %(default)s)",
    )
    ir.add_argument(
        "--no-tmdb",
        action="store_true",
        help="skip the TMDB /find and title search steps (TMDB_API_KEY is still used for "
        "rows with tmdb_id)",
    )
    ir.add_argument(
        "--wikidata",
        type=Path,
        default=None,
        help=f"Kinopoisk -> TMDB/IMDb mapping from fetch-wikidata-kinopoisk "
        f"(default: {WIKIDATA_PATH} if it exists)",
    )
    fw = sub.add_parser(
        "fetch-wikidata-kinopoisk",
        help="download the Kinopoisk -> TMDB/IMDb mapping from Wikidata into a CSV",
    )
    fw.add_argument(
        "--out", type=Path, default=WIKIDATA_PATH, help="output CSV (default: %(default)s)"
    )
    ii = sub.add_parser(
        "import-imdb-ratings",
        help="store IMDb ratings from the official non-commercial dataset for movies with an "
        "IMDb id",
    )
    ii.add_argument("--database-url", default=None, help=_DATABASE_URL_HELP)
    ii.add_argument(
        "--file",
        type=Path,
        default=None,
        help=f"a local title.ratings.tsv.gz (default: download to {DEFAULT_IMDB_DIR}, once a day)",
    )
    sk = sub.add_parser(
        "sync-kinopoisk-ratings",
        help="collect Kinopoisk ratings and vote counts for the catalog (off unless "
        "KINOPOISK_SYNC=on)",
    )
    sk.add_argument("--database-url", default=None, help=_DATABASE_URL_HELP)
    sk.add_argument(
        "--max-pages",
        type=_positive_int,
        default=DEFAULT_MAX_PAGES,
        help="most list pages in one run (default: %(default)s)",
    )
    sk.add_argument(
        "--delay",
        type=float,
        default=None,
        help="seconds between requests, at least 2 (default: env KINOPOISK_DELAY, else 4)",
    )
    sk.add_argument(
        "--restart", action="store_true", help="always start a new run from the first page"
    )
    sk.add_argument(
        "--resume-only",
        action="store_true",
        help="only continue an unfinished run started less than 7 days ago",
    )
    sk.add_argument(
        "--dry-run", action="store_true", help="parse and match, write nothing (not the run log)"
    )
    kr = sub.add_parser(
        "kinopoisk-review",
        help="manual review of Kinopoisk movies that were not found, are ambiguous or duplicated",
    )
    kr_sub = kr.add_subparsers(dest="review_command", required=True)
    kre = kr_sub.add_parser("export", help="write the open cases to a CSV (most voted first)")
    kre.add_argument("--database-url", default=None, help=_DATABASE_URL_HELP)
    kre.add_argument("--out", type=Path, default=DEFAULT_REVIEW_PATH, help="%(default)s")
    kre.add_argument("--kind", choices=REVIEW_KINDS, default=None, help="only this kind of case")
    kre.add_argument("--limit", type=_positive_int, default=None, help="at most N cases")
    kra = kr_sub.add_parser("apply", help="apply the decision column of an exported CSV")
    kra.add_argument("--database-url", default=None, help=_DATABASE_URL_HELP)
    kra.add_argument("--file", type=Path, required=True, help="the filled CSV")
    kra.add_argument(
        "--rps",
        type=_rps,
        default=DEFAULT_RPS,
        help="TMDB requests per second (default %(default)s)",
    )
    krf = kr_sub.add_parser(
        "find-missing",
        help="search TMDB for unmatched Kinopoisk movies and add the reliable matches",
    )
    krf.add_argument("--database-url", default=None, help=_DATABASE_URL_HELP)
    krf.add_argument(
        "--min-votes",
        type=_non_negative_int,
        default=DEFAULT_MIN_VOTES,
        help="only cases with at least this many Kinopoisk votes (default %(default)s)",
    )
    krf.add_argument("--limit", type=_positive_int, default=None, help="at most N cases")
    krf.add_argument("--dry-run", action="store_true", help="search and count, write nothing")
    krf.add_argument(
        "--rps",
        type=_rps,
        default=DEFAULT_RPS,
        help="TMDB requests per second (default %(default)s)",
    )
    en = sub.add_parser("enrich-movies", help="fetch movie metadata from TMDB into the database")
    en.add_argument(
        "--database-url",
        default=None,
        help=_DATABASE_URL_HELP,
    )
    en.add_argument(
        "--limit", type=_positive_int, default=None, help="maximum number of movies to enrich"
    )
    en.add_argument(
        "--refresh-titles",
        action="store_true",
        help="only refresh movies that lack a Russian title, whatever their age",
    )
    en.add_argument(
        "--missing-features",
        action="store_true",
        help="only fetch movies with a TMDB pair that have no genres/collection/companies/"
        "countries/vote yet, rated movies first",
    )
    en.add_argument(
        "--extended",
        action="store_true",
        help="fetch credits, keywords, age rating, budget and revenue for rated movies and for "
        "the public set (PUBLIC_MOVIES_LIMIT, PUBLIC_SERIES_LIMIT), then print its coverage",
    )
    en.add_argument(
        "--stale-days",
        type=_stale_days,
        default=DEFAULT_STALE_DAYS,
        help="refresh movies with ratings fetched from TMDB more than this many days ago "
        f"(1..{MAX_STALE_DAYS},"
        f" default {DEFAULT_STALE_DAYS})",
    )
    en.add_argument(
        "--catalog-stale-days",
        type=_stale_days,
        default=DEFAULT_CATALOG_STALE_DAYS,
        help="refresh the rest of the catalog (movies without ratings) fetched more than this "
        f"many days ago (1..{MAX_STALE_DAYS}, default {DEFAULT_CATALOG_STALE_DAYS})",
    )
    _add_tmdb_load_args(en)
    rn = sub.add_parser(
        "fill-russian-names",
        help="fill Russian names of people (Wikidata) and franchises (TMDB); repeat runs "
        "take only what is missing",
    )
    rn.add_argument("--database-url", default=None, help=_DATABASE_URL_HELP)
    rn.add_argument(
        "--only", choices=("people", "collections"), default=None, help="one kind of names only"
    )
    rn.add_argument("--limit", type=_positive_int, default=None, help="at most N per kind")
    rn.add_argument(
        "--retry-days",
        type=_positive_int,
        default=DEFAULT_RETRY_DAYS,
        help="look again for a missing name after this many days (default %(default)s)",
    )
    _add_tmdb_load_args(rn)
    sc = sub.add_parser(
        "sync-catalog", help="load the TMDB catalog into the database from the daily ID exports"
    )
    sc.add_argument("--database-url", default=None, help=_DATABASE_URL_HELP)
    sc.add_argument("--type", choices=("movie", "tv", "all"), default="all", dest="media_type")
    sc.add_argument(
        "--min-popularity",
        type=_non_negative_float,
        default=0.0,
        help="skip records with TMDB popularity below this (default 0)",
    )
    sc.add_argument(
        "--include-video", action="store_true", help="also load movies marked video: true"
    )
    sc.add_argument(
        "--limit", type=_positive_int, default=None, help="maximum number of new records to load"
    )
    sc.add_argument(
        "--date",
        type=_iso_date,
        default=None,
        help="export date YYYY-MM-DD (default: today UTC; the day before if not published yet)",
    )
    sc.add_argument(
        "--changes",
        action="store_true",
        help="instead of an export, apply the TMDB /changes since the last sync "
        "(--type, --since, --limit, --min-popularity apply)",
    )
    sc.add_argument(
        "--since",
        type=_iso_date,
        default=None,
        help="with --changes: start of the period if nothing was synced yet (default: 1 day ago)",
    )
    sc.add_argument(
        "--export-dir",
        type=Path,
        default=DEFAULT_EXPORT_DIR,
        help="where exports are stored (default: %(default)s)",
    )
    _add_tmdb_load_args(sc)
    sw = sub.add_parser(
        "sync-watch-providers",
        help="fetch where to watch (TMDB, JustWatch data) for the public set; run nightly",
    )
    sw.add_argument("--database-url", default=None, help=_DATABASE_URL_HELP)
    sw.add_argument(
        "--limit", type=_positive_int, default=None, help="maximum number of movies to request"
    )
    sw.add_argument(
        "--stale-days",
        type=_positive_int,
        default=WATCH_STALE_DAYS,
        help=f"request movies checked more than this many days ago (default {WATCH_STALE_DAYS})",
    )
    _add_tmdb_load_args(sw)
    be = sub.add_parser(
        "bench-recommendations",
        help="time the matrix load and get_recommendations on a database",
    )
    be.add_argument("--database-url", default=None, help=_DATABASE_URL_HELP)
    be.add_argument("--pool", choices=["ru", "world"], default="world", help="user pool")
    be.add_argument(
        "--requests", type=int, default=20, help="number of requests (default: %(default)s)"
    )
    be.add_argument("--seed", type=int, default=0, help="random seed (default: %(default)s)")
    be.add_argument(
        "--synthetic",
        type=int,
        default=None,
        metavar="N",
        help="first fill an EMPTY database with about N random ratings",
    )
    me = sub.add_parser("metrics", help="print product metrics from the event log")
    me.add_argument(
        "--database-url",
        default=None,
        help=_DATABASE_URL_HELP,
    )
    me.add_argument(
        "--since",
        type=_iso_datetime,
        default=None,
        help="only count events at or after this ISO date/time, e.g. 2026-10-01 "
        "(UTC if no zone); affects good session rates, not retention",
    )
    me.add_argument(
        "--by-variant",
        action="store_true",
        help="also print metrics per A/B variant (REC_AB_VARIANTS): users, sessions, good "
        "session rate, like/dislike ratio, 'not interested' share, 7-day retention",
    )
    ix = sub.add_parser(
        "indexnow",
        help="tell Yandex and Bing about changed addresses (IndexNow); key from env INDEXNOW_KEY",
    )
    ix.add_argument("urls", nargs="+", metavar="URL", help="full addresses on the site")
    ix.add_argument(
        "--site-url",
        default=None,
        help="site address; default env NEXT_PUBLIC_SITE_URL, else https://mycinemate.com",
    )
    mg = sub.add_parser("migrate", help="apply database migrations (alembic upgrade head)")
    mg.add_argument("--database-url", default=None, help=_DATABASE_URL_HELP)
    mg.add_argument(
        "--stamp-existing",
        action="store_true",
        help="mark an existing database created without migrations (create_all) as up to date "
        "without changing its tables",
    )
    rb = sub.add_parser(
        "rotate-backups",
        help="delete old cinemate-YYYYMMDD.dump files, keeping the newest daily and Sunday ones",
    )
    rb.add_argument("--dir", type=Path, required=True, help="directory with the dumps")
    rb.add_argument(
        "--keep-daily", type=_positive_int, default=7, help="newest dumps to keep (default 7)"
    )
    rb.add_argument(
        "--keep-weekly",
        type=_positive_int,
        default=4,
        help="newest Sunday dumps to keep (default 4)",
    )
    ub = sub.add_parser(
        "upload-backup",
        help="upload an encrypted dump (cinemate-YYYYMMDD.dump.age) to S3-compatible storage "
        "and rotate the copies there; settings from env BACKUP_S3_* and BACKUP_AGE_RECIPIENT",
    )
    ub.add_argument("--file", type=Path, required=True, help="the .dump.age file to upload")
    sv = sub.add_parser("serve", help="run the web API")
    sv.add_argument("--host", default="127.0.0.1", help="bind address (default: %(default)s)")
    sv.add_argument("--port", type=int, default=8000, help="bind port (default: %(default)s)")
    sv.add_argument("--database-url", default=None, help=_DATABASE_URL_HELP)
    sv.add_argument(
        "--cookie-secure",
        action="store_true",
        help="set the Secure flag on the session cookie (use over HTTPS); "
        "otherwise env COOKIE_SECURE (1/true/yes/on), default off",
    )
    return parser


def _iso_datetime(text: str) -> datetime:
    try:
        value = datetime.fromisoformat(text)
    except ValueError:
        raise argparse.ArgumentTypeError(f"invalid ISO date/time: {text!r}") from None
    return value if value.tzinfo else value.replace(tzinfo=UTC)


def _run_serve(args: argparse.Namespace) -> int:
    import uvicorn

    from cinemate.api.app import create_app, resolve_cookie_secure

    try:
        cookie_secure = resolve_cookie_secure(args.cookie_secure)
    except ValueError as exc:
        print(f"cinemate serve: error: {exc}", file=sys.stderr)
        return 2
    try:
        app = create_app(args.database_url, cookie_secure=cookie_secure)
    except (ArgumentError, ImportError):
        print("cinemate serve: error: invalid database URL", file=sys.stderr)
        return 2
    except SchemaNotMigratedError as exc:
        print(f"cinemate serve: error: {exc}", file=sys.stderr)
        return 2
    uvicorn.run(app, host=args.host, port=args.port)
    return 0


def _run_rotate_backups(args: argparse.Namespace) -> int:
    try:
        removed = rotate_backups(args.dir, args.keep_daily, args.keep_weekly)
    except OSError as exc:
        print(f"cinemate rotate-backups: error: {exc.strerror or exc}", file=sys.stderr)
        return 1
    for path in removed:
        print(f"removed {path.name}")
    print(f"rotate-backups: removed {len(removed)} old dump(s) from {args.dir}")
    return 0


def _run_upload_backup(args: argparse.Namespace) -> int:
    from cinemate.offsite import OffsiteConfig, OffsiteError, make_client, upload_and_rotate

    try:
        config = OffsiteConfig.from_env()
        removed = upload_and_rotate(args.file, make_client(config), config.bucket)
    except OffsiteError as exc:
        print(f"cinemate upload-backup: error: {exc}", file=sys.stderr)
        return 1
    print(f"upload-backup: uploaded {args.file.name}, removed {len(removed)} old copy(ies)")
    return 0


def _run_migrate(args: argparse.Namespace) -> int:
    try:
        engine = make_engine(resolve_database_url(args.database_url))
    except (ArgumentError, ImportError):
        print("cinemate migrate: error: invalid database URL", file=sys.stderr)
        return 2
    if args.stamp_existing:
        if current_revision(engine) is not None:
            print(
                "cinemate migrate: error: the database is already under migration control; "
                "run `cinemate migrate` without --stamp-existing",
                file=sys.stderr,
            )
            return 2
        if not has_tables(engine):
            print(
                "cinemate migrate: error: the database has no tables to stamp; "
                "run `cinemate migrate` without --stamp-existing",
                file=sys.stderr,
            )
            return 2
        stamp_head(engine)
        print("stamped the existing database as up to date")
        return 0
    if current_revision(engine) is None and has_tables(engine):
        print(
            "cinemate migrate: error: the database was created without migrations; "
            "run `cinemate migrate --stamp-existing` first",
            file=sys.stderr,
        )
        return 2
    upgrade_head(engine)
    print("database schema is up to date")
    return 0


def _run_indexnow(args: argparse.Namespace) -> int:
    key = os.environ.get("INDEXNOW_KEY", "").strip()
    if not key:
        print("indexnow: set INDEXNOW_KEY", file=sys.stderr)
        return 2
    site = (args.site_url or os.environ.get("NEXT_PUBLIC_SITE_URL") or "").strip()
    try:
        sent = submit_urls(args.urls, key, site or "https://mycinemate.com")
    except IndexNowError as exc:
        print(f"indexnow: {exc}", file=sys.stderr)
        return 1
    print(f"indexnow: sent {sent} address(es)")
    return 0


def _run_metrics(args: argparse.Namespace) -> int:
    engine = _open_engine(args)
    if engine is None:
        return 2
    with Session(engine) as session:
        overall = good_session_rate(session, args.since)
        like_only = good_session_rate(session, args.since, LIKE_ONLY)
        wants = want_share(session, args.since)
        by_strategy = good_session_rate_by_strategy(session, args.since)
        by_filters = good_session_rate_by_filters(session, args.since)
        retention = retention_7d(session)
        variants = metrics_by_variant(session, args.since) if args.by_variant else {}
        prompts = save_prompt_stats(session, args.since)
    print(f"good session rate: {overall.rate:.4f} ({overall.good}/{overall.total} sessions)")
    print(
        f"  likes only (before the watchlist): {like_only.rate:.4f} "
        f"({like_only.good}/{like_only.total})"
    )
    print(f"  watchlist share of reactions: {wants:.4f}")
    for strategy, rate in by_strategy.items():
        print(f"  {strategy}: {rate.rate:.4f} ({rate.good}/{rate.total})")
    for name, rate in by_filters.items():
        print(f"  {name}: {rate.rate:.4f} ({rate.good}/{rate.total})")
    print(f"7-day retention: {retention:.4f}")
    if prompts:
        print("save prompts by reason:")
    for reason, p in prompts.items():
        print(
            f"  {reason}: shown {p.shown} ({p.users} people), clicked {p.clicked}, "
            f"saved {p.saved} ({p.saved_share:.4f})"
        )
    if args.by_variant:
        print("by variant:" if variants else "by variant: no sessions")
    for name, m in variants.items():
        ratio = "n/a" if m.like_dislike_ratio is None else f"{m.like_dislike_ratio:.2f}"
        print(
            f"  {name}: users {m.users}, sessions {m.sessions}, "
            f"good session rate {m.good_session_rate:.4f} ({m.good_sessions}/{m.sessions}), "
            f"likes only {m.like_only_good_session_rate:.4f}, "
            f"watchlist share {m.want_share:.4f} ({m.wants}), "
            f"likes/dislikes {ratio} ({m.likes}/{m.dislikes}), "
            f"not interested {m.not_interested_share:.4f}, 7-day retention {m.retention_7d:.4f}"
        )
    return 0


def _run_bench(args: argparse.Namespace) -> int:
    from cinemate.bench import fill_synthetic, format_bench, run_bench

    if args.requests < 1:
        print("cinemate bench-recommendations: error: --requests must be >= 1", file=sys.stderr)
        return 2
    engine = _open_engine(args)
    if engine is None:
        return 2
    try:
        if args.synthetic is not None:
            count = fill_synthetic(engine, args.synthetic, args.pool, args.seed)
            print(f"inserted {count} synthetic ratings")
        print(format_bench(run_bench(engine, args.pool, args.requests, args.seed)))
    except ValueError as exc:
        print(f"cinemate bench-recommendations: error: {exc}", file=sys.stderr)
        return 2
    return 0


def _run_sync_catalog(args: argparse.Namespace) -> int:
    api_key = os.environ.get("TMDB_API_KEY")
    if not api_key:
        print("cinemate sync-catalog: error: TMDB_API_KEY is not set", file=sys.stderr)
        return 2
    engine = _open_engine(args)
    if engine is None:
        return 2

    def progress(done: int, total: int, rate: float, eta: float | None) -> None:
        left = f", about {int(eta // 60)} min left" if eta is not None else ""
        print(
            f"processed {done}/{total}, {rate:.1f}/s{left} "
            f"(workers {args.workers}, rps {args.rps:g})",
            flush=True,
        )

    types = ("movie", "tv") if args.media_type == "all" else (args.media_type,)
    if args.changes:
        return _run_sync_changes(args, engine, api_key, types)
    if args.since is not None:
        print("cinemate sync-catalog: error: --since needs --changes", file=sys.stderr)
        return 2
    with Session(engine) as session:
        try:
            stats = sync_catalog(
                session,
                _bulk_client(args, api_key),
                types=types,
                min_popularity=args.min_popularity,
                include_video=args.include_video,
                limit=args.limit,
                workers=args.workers,
                day=args.date,
                export_dir=args.export_dir,
                progress=progress,
            )
        except (TmdbError, CatalogSyncError) as exc:
            print(f"cinemate sync-catalog: error: {exc}", file=sys.stderr)
            return 1
    print(
        f"records in export: {stats.in_export}, skipped: {stats.skipped_adult} adult, "
        f"{stats.skipped_video} video, {stats.skipped_low_popularity} below min popularity; "
        f"already in catalog: {stats.already_present}, added: {stats.added}, "
        f"not found: {stats.not_found}, remaining: {stats.remaining}"
    )
    return 0


def _run_sync_changes(args: argparse.Namespace, engine, api_key: str, types: tuple) -> int:
    def progress(tmdb_type: str, done: int, total: int) -> None:
        print(
            f"{tmdb_type}: processed {done}/{total} (workers {args.workers}, rps {args.rps:g})",
            flush=True,
        )

    since = datetime(args.since.year, args.since.month, args.since.day, tzinfo=UTC)
    with Session(engine) as session:
        try:
            stats = sync_changes(
                session,
                _bulk_client(args, api_key),
                types=types,
                since=since if args.since else None,
                min_popularity=args.min_popularity,
                limit=args.limit,
                workers=args.workers,
                progress=progress,
                report=lambda line: print(line, flush=True),
            )
        except ChangesPeriodTooLong as exc:
            print(
                f"cinemate sync-catalog: error: {exc}; run `cinemate sync-catalog` "
                "(full load from the ID export) instead of --changes",
                file=sys.stderr,
            )
            return 2
        except TmdbError as exc:
            print(f"cinemate sync-catalog: error: {exc}", file=sys.stderr)
            return 1
    print(
        f"period: {stats.start:%Y-%m-%d %H:%M} .. {stats.end:%Y-%m-%d %H:%M} UTC, "
        f"changed records: {stats.changed}, updated: {stats.updated}, added: {stats.added}, "
        f"not found: {stats.not_found}, below min popularity: {stats.skipped_low_popularity}, "
        f"already fresh: {stats.up_to_date}, remaining: {stats.remaining}, "
        f"failed: {stats.failed}"
    )
    return 0


def _run_import_imdb_ratings(args: argparse.Namespace) -> int:
    path = args.file
    if path is None:
        try:
            path = ensure_imdb_ratings()
        except (OSError, urllib.error.URLError) as exc:
            print(f"cinemate import-imdb-ratings: error: download failed: {exc}", file=sys.stderr)
            return 1
    engine = _open_engine(args)
    if engine is None:
        return 2
    with Session(engine) as session:
        try:
            stats = import_imdb_ratings(session, path)
        except OSError as exc:
            print(
                f"cinemate import-imdb-ratings: error: cannot read {path}: {exc.strerror or exc}",
                file=sys.stderr,
            )
            return 2
        except (ValueError, EOFError) as exc:
            print(f"cinemate import-imdb-ratings: error: {path}: {exc}", file=sys.stderr)
            return 2
        session.commit()
    print(f"rows in dataset: {stats.rows}, matched: {stats.matched}, updated: {stats.updated}")
    return 0


DEFAULT_REVIEW_PATH = Path("data") / "kinopoisk_review.csv"


def _kinopoisk_delay(args: argparse.Namespace) -> float:
    """``--delay`` > env ``KINOPOISK_DELAY`` > 4 seconds; ``ValueError`` if unusable."""
    raw = args.delay if args.delay is not None else os.environ.get("KINOPOISK_DELAY") or None
    try:
        delay = float(raw) if raw is not None else DEFAULT_DELAY
    except ValueError:
        raise ValueError("KINOPOISK_DELAY is not a number") from None
    if not delay >= MIN_DELAY:
        raise ValueError(f"the delay must be at least {MIN_DELAY:g} seconds")
    return delay


def _run_sync_kinopoisk(args: argparse.Namespace) -> int:
    command = "cinemate sync-kinopoisk-ratings"
    if args.restart and args.resume_only:
        print(f"{command}: error: --restart and --resume-only exclude each other", file=sys.stderr)
        return 2
    if os.environ.get("KINOPOISK_SYNC", "").strip().lower() != "on":
        print("сбор рейтингов Кинопоиска выключен (KINOPOISK_SYNC)")
        return 0
    try:
        delay = _kinopoisk_delay(args)
    except ValueError as exc:
        print(f"{command}: error: {exc}", file=sys.stderr)
        return 2
    wikidata = None
    if WIKIDATA_PATH.exists():
        try:
            wikidata = load_mapping(WIKIDATA_PATH)
        except (OSError, ValueError, csv.Error) as exc:
            reason = exc.strerror if isinstance(exc, OSError) else exc
            print(f"{command}: error: cannot read {WIKIDATA_PATH}: {reason}", file=sys.stderr)
            return 2
    engine = _open_engine(args)
    if engine is None:
        return 2
    started = time.monotonic()
    first_page: list[int] = []  # last_page before this invocation's first page

    def progress(run: KinopoiskSyncRun) -> None:
        first_page.append(run.last_page - 1) if not first_page else None
        done = run.last_page - first_page[0]
        pages_per_min = done / max((time.monotonic() - started) / 60, 1e-9)
        print(
            f"page {run.last_page}: seen {run.seen}, matched {run.matched}, "
            f"updated {run.updated}, {pages_per_min:.1f} pages/min",
            flush=True,
        )

    with Session(engine) as session:
        outcome = sync_kinopoisk_ratings(
            session,
            KinopoiskClient(delay=delay),
            max_pages=args.max_pages,
            restart=args.restart,
            resume_only=args.resume_only,
            dry_run=args.dry_run,
            wikidata=wikidata,
            progress=progress,
        )
        run = outcome.run
        if run is not None:  # read inside the session: the run row expires after a commit
            print(
                f"run {'(dry run) ' if args.dry_run else ''}pages: {run.pages}, last page: "
                f"{run.last_page}, cards seen: {run.seen}, without rating: {run.without_rating}, "
                f"matched: {run.matched}, updated: {run.updated}, unmatched: {run.unmatched}, "
                f"ambiguous: {run.ambiguous}, conflicts: {run.conflicts}"
            )
            print(
                f"duplicates (movie already has another kp_id, rating not overwritten): "
                f"{run.duplicates}"
            )
            if outcome.steps is not None:
                names = {
                    "known": "by stored kp_id",
                    "wikidata": "by Wikidata",
                    "title": "by original title and year",
                    "title_year": "by original title, year ±1",
                    "title_ru": "by Russian title and title_ru",
                }
                print(
                    "matched per step: "
                    + ", ".join(f"{names[k]}: {n}" for k, n in outcome.steps.items())
                )
    if outcome.message:
        print(outcome.message, file=sys.stderr if outcome.exit_code else sys.stdout)
    return outcome.exit_code


def _run_kinopoisk_review(args: argparse.Namespace) -> int:
    command = f"cinemate kinopoisk-review {args.review_command}"
    api_key = os.environ.get("TMDB_API_KEY")
    if args.review_command == "find-missing" and not api_key:
        print(f"{command}: error: TMDB_API_KEY is not set", file=sys.stderr)
        return 2
    engine = _open_engine(args)
    if engine is None:
        return 2
    if args.review_command == "find-missing":
        return _run_find_missing(args, engine, _bulk_client(args, api_key or ""))
    with Session(engine) as session:
        if args.review_command == "export":
            count = export_review(session, args.out, args.kind, args.limit)
            print(f"cases exported: {count} -> {args.out}")
            return 0
        try:
            stats = apply_decisions(
                session, args.file, client=_bulk_client(args, api_key) if api_key else None
            )
        except (OSError, ValueError, csv.Error) as exc:
            session.rollback()
            reason = exc.strerror if isinstance(exc, OSError) else exc
            print(f"{command}: error: cannot read {args.file}: {reason}", file=sys.stderr)
            return 2
        session.commit()
    for line, reason in stats.errors:
        print(f"line {line}: {reason}", file=sys.stderr)
    print(f"applied: {stats.applied}, skipped: {stats.skipped}, errors: {len(stats.errors)}")
    return 1 if stats.errors else 0


def _run_find_missing(args: argparse.Namespace, engine: Engine, client: TmdbClient) -> int:
    command = "cinemate kinopoisk-review find-missing"
    with Session(engine) as session:
        try:
            stats = find_missing(
                session,
                client,
                min_votes=args.min_votes,
                limit=args.limit,
                dry_run=args.dry_run,
                report=lambda line: print(line, flush=True),
            )
        except TmdbError as exc:
            print(f"{command}: error: {exc}", file=sys.stderr)
            return 1
        finally:
            if args.dry_run:
                session.rollback()
    print(
        f"{'(dry run) ' if args.dry_run else ''}checked: {stats.checked}, found: {stats.found}, "
        f"added: {stats.added}, linked: {stats.linked}, several variants: {stats.several}, "
        f"refused: {stats.refused}, not found: {stats.not_found}"
    )
    return 0


def _run_enrich(args: argparse.Namespace) -> int:
    api_key = os.environ.get("TMDB_API_KEY")
    if not api_key:
        print("cinemate enrich-movies: error: TMDB_API_KEY is not set", file=sys.stderr)
        return 2
    engine = _open_engine(args)
    if engine is None:
        return 2
    try:
        set_limit = public_limit() if args.extended else 0
    except ValueError as exc:
        print(f"cinemate enrich-movies: error: {exc}", file=sys.stderr)
        return 2
    with Session(engine) as session:
        try:
            stats = enrich_movies(
                session,
                _bulk_client(args, api_key),
                limit=args.limit,
                refresh_titles=args.refresh_titles,
                missing_features=args.missing_features,
                stale_days=args.stale_days,
                catalog_stale_days=args.catalog_stale_days,
                workers=args.workers,
                extended=args.extended,
                public_limit=set_limit,
                report=lambda line: print(line, flush=True),
            )
        except ValueError as exc:
            print(f"cinemate enrich-movies: error: {exc}", file=sys.stderr)
            return 2
        except TmdbError as exc:
            print(f"cinemate enrich-movies: error: {exc}", file=sys.stderr)
            return 1
    print(
        f"movies enriched: {stats.enriched}, not found: {stats.not_found}, "
        f"skipped (no TMDB pair): {stats.skipped}, failed: {stats.failed}"
    )
    if args.extended:
        with Session(engine) as session:
            cov = public_coverage(session, set_limit)
        print(
            f"public set coverage: {cov.total} movies, with credits: {cov.credits}, "
            f"keywords: {cov.keywords}, age rating: {cov.certification}, "
            f"franchise: {cov.collection}, "
            f"English overview: {cov.overview_en}, Russian overview: {cov.overview_ru}"
        )
    return 0


def _run_sync_watch_providers(args: argparse.Namespace) -> int:
    api_key = os.environ.get("TMDB_API_KEY")
    if not api_key:
        print("cinemate sync-watch-providers: error: TMDB_API_KEY is not set", file=sys.stderr)
        return 2
    engine = _open_engine(args)
    if engine is None:
        return 2
    try:
        public = public_limit()
    except ValueError as exc:
        print(f"cinemate sync-watch-providers: error: {exc}", file=sys.stderr)
        return 2
    with Session(engine) as session:
        try:
            stats = sync_watch_providers(
                session,
                _bulk_client(args, api_key),
                public,
                limit=args.limit,
                stale_days=args.stale_days,
                workers=args.workers,
                report=lambda line: print(line, flush=True),
            )
        except TmdbError as exc:
            print(f"cinemate sync-watch-providers: error: {exc}", file=sys.stderr)
            return 1
    print(
        f"movies checked: {stats.updated}, with services: {stats.with_data}, "
        f"not found: {stats.not_found}, failed: {stats.failed}"
    )
    return 0


def _run_fill_russian_names(args: argparse.Namespace) -> int:
    command = "fill-russian-names"
    api_key = os.environ.get("TMDB_API_KEY")
    if args.only != "people" and not api_key:
        print(f"cinemate {command}: error: TMDB_API_KEY is not set", file=sys.stderr)
        return 2
    engine = _open_engine(args)
    if engine is None:
        return 2
    report = lambda line: print(line, flush=True)  # noqa: E731
    try:
        with Session(engine) as session:
            if args.only != "collections":
                stats = fill_people_names(
                    session, limit=args.limit, retry_days=args.retry_days, report=report
                )
                print(f"people looked up: {stats.checked}, named: {stats.filled}")
            if args.only != "people":
                stats = fill_collection_names(
                    session,
                    _bulk_client(args, api_key),
                    limit=args.limit,
                    retry_days=args.retry_days,
                    workers=args.workers,
                    report=report,
                )
                print(
                    f"collections looked up: {stats.checked}, named: {stats.filled}, "
                    f"failed: {stats.failed}"
                )
            cov = names_coverage(session)
    except (WikidataError, TmdbError) as exc:
        print(f"cinemate {command}: error: {exc}", file=sys.stderr)
        return 1
    print(
        f"coverage: people {cov.people_ru}/{cov.people}, "
        f"collections {cov.collections_ru}/{cov.collections}"
    )
    return 0


def _print_progress(read: int) -> None:
    print(f"ratings read: {read}", flush=True)


def _download_dataset(args: argparse.Namespace, command: str) -> Path | None:
    """The dataset directory; prints an error and returns ``None`` if the download fails."""
    try:
        return ensure_movielens(args.data_dir, args.dataset)
    except (ChecksumError, urllib.error.URLError) as exc:
        print(f"cinemate {command}: error: cannot get {args.dataset}: {exc}", file=sys.stderr)
        return None


def _run_import(args: argparse.Namespace) -> int:
    dataset = _download_dataset(args, "import-movielens")
    if dataset is None:
        return 2
    engine = _open_engine(args)
    if engine is None:
        return 2
    with Session(engine) as session:
        stats = import_movielens(
            session,
            dataset,
            MovieLensBinarizer(),
            min_user_ratings=args.min_user_ratings,
            max_users=args.max_users,
            seed=args.seed,
            progress=_print_progress,
        )
    print(
        f"movies added: {stats.movies_added}, movies merged: {stats.movies_merged}, "
        f"users added: {stats.users_added}, "
        f"ratings added: {stats.ratings_added}, ratings skipped: {stats.ratings_skipped}, "
        f"popularity updated: {stats.popularity_updated}"
    )
    return 0


def _run_fetch_wikidata(args: argparse.Namespace) -> int:
    command = args.command
    try:
        result = fetch_mapping(progress=lambda n: print(f"rows read: {n}", flush=True))
        save_mapping(args.out, result.entries)
    except WikidataError as exc:
        print(f"cinemate {command}: error: {exc}", file=sys.stderr)
        return 1
    except OSError as exc:
        print(
            f"cinemate {command}: error: cannot write {args.out}: {exc.strerror}", file=sys.stderr
        )
        return 2
    print(f"mapping rows written: {len(result.entries)}, ambiguous dropped: {result.dropped}")
    return 0


def _run_import_ratings_csv(args: argparse.Namespace) -> int:
    command = args.command
    if not args.rel_threshold > 0:
        print(f"cinemate {command}: error: --rel-threshold must be > 0", file=sys.stderr)
        return 2
    types = [t for t in args.types.split(",") if t.strip()] if args.types is not None else None
    try:
        ratings = load_ratings(args.file, types)
    except OSError as exc:
        print(
            f"cinemate {command}: error: cannot read {args.file}: {exc.strerror}", file=sys.stderr
        )
        return 2
    except ValueError as exc:
        print(f"cinemate {command}: error: {args.file}: {exc}", file=sys.stderr)
        return 2
    binarizer = RelativeMeanBinarizer.fit(
        ratings, min_ratings=CSV_MIN_RATINGS, threshold=args.rel_threshold
    )
    api_key = os.environ.get("TMDB_API_KEY")
    if not api_key:
        print(
            f"cinemate {command}: warning: TMDB_API_KEY is not set, working as with --no-tmdb",
            file=sys.stderr,
        )
    client = TmdbClient(api_key) if api_key else None
    wikidata_path = args.wikidata if args.wikidata is not None else WIKIDATA_PATH
    wikidata = None
    if args.wikidata is not None or wikidata_path.exists():
        try:
            wikidata = load_mapping(wikidata_path)
        except (OSError, ValueError, csv.Error) as exc:
            reason = exc.strerror if isinstance(exc, OSError) else exc
            print(
                f"cinemate {command}: error: cannot read {wikidata_path}: {reason}",
                file=sys.stderr,
            )
            return 2
    engine = _open_engine(args)
    if engine is None:
        return 2
    with Session(engine) as session:
        try:
            stats = import_ratings_csv(
                session,
                args.file,
                binarizer,
                types,
                client=client,
                use_tmdb=client is not None and not args.no_tmdb,
                wikidata=wikidata,
            )
        except ValueError as exc:
            print(f"cinemate {command}: error: {args.file}: {exc}", file=sys.stderr)
            return 2
        except TmdbError as exc:
            print(f"cinemate {command}: error: {exc}", file=sys.stderr)
            return 1
    print(
        f"matched by TMDB pair: {stats.matched_by_tmdb}, by IMDb: {stats.matched_by_imdb}, "
        f"by Kinopoisk: {stats.matched_by_kinopoisk}, by Wikidata: {stats.matched_by_wikidata}, "
        f"merged by Wikidata: {stats.merged_by_wikidata}, by search: {stats.matched_by_search}, "
        f"unresolved: {stats.unresolved}, conflicts: {stats.conflicts}"
    )
    print(
        f"movies merged: {stats.movies_merged}, movies added: {stats.movies_added}, "
        f"movies ambiguous: {stats.movies_ambiguous}, "
        f"movies skipped (no title): {stats.movies_skipped_no_title}, "
        f"users added: {stats.users_added}, ratings added: {stats.ratings_added}, "
        f"ratings skipped: {stats.ratings_skipped}, "
        f"popularity updated: {stats.popularity_updated}"
    )
    return 0


def _settings_from_env(command: str) -> RecommenderSettings | None:
    """Read ``REC_*`` from the environment; print an error and return ``None`` if invalid."""
    try:
        return RecommenderSettings.from_env()
    except ValueError as exc:
        print(f"cinemate {command}: error: {exc}", file=sys.stderr)
        return None


def _make_splits(args: argparse.Namespace, command: str, ratings: list) -> list[Split] | None:
    """Splits for ``--seeds`` (or the single ``--seed``); prints an error and returns ``None``."""
    try:
        seeds = parse_seeds(args.seeds) if args.seeds is not None else [args.seed]
    except ValueError as exc:
        print(f"cinemate {command}: error: {exc}", file=sys.stderr)
        return None
    splits = []
    for seed in seeds:
        train, test = split_ratings(ratings, seed=seed)
        splits.append(Split(seed, train, test))
    return splits


def _parse_blend(args: argparse.Namespace, command: str) -> list[float] | None:
    """Parse ``--blend-full-at``; print an error and return ``None`` if invalid."""
    try:
        values = parse_values(args.blend_full_at, float)
        if not all(v > 0 for v in values):
            raise ValueError("--blend-full-at values must be > 0")
    except ValueError as exc:
        print(f"cinemate {command}: error: {exc}", file=sys.stderr)
        return None
    return values


def _check_seeds(args: argparse.Namespace, command: str) -> bool:
    try:
        if args.seeds is not None:
            parse_seeds(args.seeds)
    except ValueError as exc:
        print(f"cinemate {command}: error: {exc}", file=sys.stderr)
        return False
    return True


def _load_source(args: argparse.Namespace, command: str) -> tuple[list[Rating], Binarizer] | None:
    """Ratings and binarizer for ``--source``; prints an error and returns ``None`` if invalid."""
    if args.source == "movielens":
        for flag, value in (
            ("--ratings-csv", args.ratings_csv),
            ("--types", args.types),
            ("--rel-threshold", args.rel_threshold),
        ):
            if value is not None:
                print(f"cinemate {command}: error: {flag} requires --source csv", file=sys.stderr)
                return None
        dataset = _download_dataset(args, command)
        if dataset is None:
            return None
        path = dataset / "ratings.csv"
        if args.min_user_ratings <= 0 and args.max_users is None:
            return list(parse_ratings(path)), MovieLensBinarizer()
        selected = iter_ratings(
            path,
            min_user_ratings=args.min_user_ratings,
            max_users=args.max_users,
            seed=args.seed,
        )
        return list(selected), MovieLensBinarizer()
    for flag, used in (
        ("--dataset", args.dataset != DATASET_DIR),
        ("--min-user-ratings", args.min_user_ratings > 0),
        ("--max-users", args.max_users is not None),
    ):
        if used:
            print(f"cinemate {command}: error: {flag} requires --source movielens", file=sys.stderr)
            return None
    if args.ratings_csv is None:
        print(f"cinemate {command}: error: --source csv requires --ratings-csv", file=sys.stderr)
        return None
    threshold = 0.5 if args.rel_threshold is None else args.rel_threshold
    if not threshold > 0:
        print(f"cinemate {command}: error: --rel-threshold must be > 0", file=sys.stderr)
        return None
    types = [t for t in args.types.split(",") if t.strip()] if args.types is not None else None
    try:
        ratings = load_ratings(args.ratings_csv, types)
    except OSError as exc:
        print(
            f"cinemate {command}: error: cannot read {args.ratings_csv}: {exc.strerror}",
            file=sys.stderr,
        )
        return None
    except ValueError as exc:
        print(f"cinemate {command}: error: {args.ratings_csv}: {exc}", file=sys.stderr)
        return None
    binarizer = RelativeMeanBinarizer.fit(ratings, min_ratings=CSV_MIN_RATINGS, threshold=threshold)
    return ratings, binarizer


def _taste_features(
    args: argparse.Namespace, command: str
) -> dict[int | str, MovieFeatures] | None:
    """Genres and years of the MovieLens movies for ``cf+taste``; ``None`` for other sources."""
    if args.source != "movielens":
        return None
    dataset = _download_dataset(args, command)
    if dataset is None or not (dataset / "movies.csv").is_file():
        return None
    return movielens_features(dataset / "movies.csv")


def _run_evaluate(args: argparse.Namespace) -> int:
    if not args.pop_penalty >= 0:
        print("cinemate evaluate: error: --pop-penalty must be >= 0", file=sys.stderr)
        return 2
    if args.significance < 0:
        print("cinemate evaluate: error: --significance must be >= 0", file=sys.stderr)
        return 2
    if not args.sim_power > 0:
        print("cinemate evaluate: error: --sim-power must be > 0", file=sys.stderr)
        return 2
    if not args.mass_lambda >= 0:
        print("cinemate evaluate: error: --mass-lambda must be >= 0", file=sys.stderr)
        return 2
    if args.new_user_ratings is not None and args.new_user_ratings < 1:
        print("cinemate evaluate: error: --new-user-ratings must be >= 1", file=sys.stderr)
        return 2
    if args.new_user_pick != "random" and args.new_user_ratings is None:
        print(
            "cinemate evaluate: error: --new-user-pick requires --new-user-ratings", file=sys.stderr
        )
        return 2
    if args.new_user_seen != "all" and args.new_user_ratings is None:
        print(
            "cinemate evaluate: error: --new-user-seen requires --new-user-ratings", file=sys.stderr
        )
        return 2
    if args.item_min_overlap < 1:
        print("cinemate evaluate: error: --item-min-overlap must be >= 1", file=sys.stderr)
        return 2
    if not args.item_lambda >= 0:
        print("cinemate evaluate: error: --item-lambda must be >= 0", file=sys.stderr)
        return 2
    if not 0 < args.user_fraction <= 1:
        print("cinemate evaluate: error: --user-fraction must be in (0, 1]", file=sys.stderr)
        return 2
    if args.user_fraction != 1.0 and args.new_user_ratings is None:
        print(
            "cinemate evaluate: error: --user-fraction requires --new-user-ratings",
            file=sys.stderr,
        )
        return 2
    if not _check_seeds(args, "evaluate"):
        return 2
    blend = _parse_blend(args, "evaluate")
    if blend is None:
        return 2
    settings = _settings_from_env("evaluate")
    if settings is None:
        return 2
    source = _load_source(args, "evaluate")
    if source is None:
        return 2
    ratings, binarizer = source
    splits = _make_splits(args, "evaluate", ratings)
    assert splits is not None
    features = _taste_features(args, "evaluate")
    result = evaluate_seeds(
        splits,
        binarizer,
        k=args.k,
        lam=args.lam,
        min_overlap=args.min_overlap,
        top_n=args.top_n,
        pop_penalty=args.pop_penalty,
        significance=args.significance,
        sim_power=args.sim_power,
        shrink=args.shrink,
        mass_lambda=args.mass_lambda,
        new_user_ratings=args.new_user_ratings,
        settings=settings,
        new_user_pick=args.new_user_pick,
        new_user_seen=args.new_user_seen,
        blend_full_at=blend,
        item_min_overlap=args.item_min_overlap,
        item_lam=args.item_lambda,
        user_fraction=args.user_fraction,
        features=features,
    )
    print(format_summary(describe_ratings(ratings, binarizer)))
    print(format_table(result, args.top_n))
    return 0


def _run_evaluate_similar(args: argparse.Namespace) -> int:
    if args.movies < 1 or args.top_n < 1 or args.min_support < 1 or args.pop_exponent < 0:
        print("cinemate evaluate-similar: error: invalid numeric option", file=sys.stderr)
        return 2
    source = _load_source(args, "evaluate-similar")
    if source is None:
        return 2
    ratings, binarizer = source
    train, test = split_ratings(ratings, seed=args.seed)
    result = evaluate_similar(
        train,
        test,
        binarizer,
        n_movies=args.movies,
        top_n=args.top_n,
        min_support=args.min_support,
        pop_exponent=args.pop_exponent,
        variants=[(f"similar(a={a})", a) for a in (0.0, 0.25, 0.75, 1.0)],
    )
    print(format_similar_table(result))
    return 0


def _run_tune(args: argparse.Namespace) -> int:
    try:
        grid = {
            "k": parse_values(args.k, int),
            "lam": parse_values(args.lam, float),
            "min_overlap": parse_values(args.min_overlap, int),
            "pop_penalty": parse_values(args.pop_penalty, float),
            "significance": parse_values(args.significance, int),
            "sim_power": parse_values(args.sim_power, float),
            "shrink": parse_values(args.shrink, str),
            "mass_lambda": parse_values(args.mass_lambda, float),
        }
        if not all(v > 0 for v in grid["sim_power"]):
            raise ValueError("sim_power values must be > 0")
        if not all(v in ("count", "mass") for v in grid["shrink"]):
            raise ValueError("shrink values must be count or mass")
        if not all(v >= 0 for v in grid["mass_lambda"]):
            raise ValueError("mass_lambda values must be >= 0")
        if not all(v >= 0 for v in grid["pop_penalty"]):
            raise ValueError("pop_penalty values must be >= 0")
        if not all(v >= 0 for v in grid["significance"]):
            raise ValueError("significance values must be >= 0")
        taste_grid = {
            "taste_weight": parse_values(args.taste_weight, float),
            "taste_interest_weight": parse_values(args.taste_interest, float),
        }
        if not all(v >= 0 for values in taste_grid.values() for v in values):
            raise ValueError("--taste-weight and --taste-interest values must be >= 0")
    except ValueError as exc:
        print(f"cinemate tune: error: {exc}", file=sys.stderr)
        return 2
    if args.new_user_ratings is not None and args.new_user_ratings < 1:
        print("cinemate tune: error: --new-user-ratings must be >= 1", file=sys.stderr)
        return 2
    if args.new_user_pick != "random" and args.new_user_ratings is None:
        print("cinemate tune: error: --new-user-pick requires --new-user-ratings", file=sys.stderr)
        return 2
    if args.new_user_seen != "all" and args.new_user_ratings is None:
        print("cinemate tune: error: --new-user-seen requires --new-user-ratings", file=sys.stderr)
        return 2
    if not 0 < args.user_fraction <= 1:
        print("cinemate tune: error: --user-fraction must be in (0, 1]", file=sys.stderr)
        return 2
    if args.user_fraction != 1.0 and args.new_user_ratings is None:
        print("cinemate tune: error: --user-fraction requires --new-user-ratings", file=sys.stderr)
        return 2
    if not _check_seeds(args, "tune"):
        return 2
    blend = _parse_blend(args, "tune")
    if blend is None:
        return 2
    settings = _settings_from_env("tune")
    if settings is None:
        return 2
    source = _load_source(args, "tune")
    if source is None:
        return 2
    ratings, binarizer = source
    splits = _make_splits(args, "tune", ratings)
    assert splits is not None
    first, *rest = splits
    features = _taste_features(args, "tune")
    result = tune(
        first.train,
        first.test,
        binarizer,
        grid,
        top_n=args.top_n,
        new_user_ratings=args.new_user_ratings,
        seed=first.seed,
        settings=settings,
        extra_splits=rest,
        new_user_pick=args.new_user_pick,
        new_user_seen=args.new_user_seen,
        blend_full_at=blend,
        user_fraction=args.user_fraction,
        features=features,
        taste_grid=taste_grid,
    )
    print(format_summary(describe_ratings(ratings, binarizer)))
    print(format_tune_table(result, args.top_n))
    return 0


def main(argv: Sequence[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    if args.command == "evaluate":
        return _run_evaluate(args)
    if args.command == "tune":
        return _run_tune(args)
    if args.command == "evaluate-similar":
        return _run_evaluate_similar(args)
    if args.command == "import-movielens":
        return _run_import(args)
    if args.command == "import-ratings-csv":
        return _run_import_ratings_csv(args)
    if args.command == "kinopoisk-review":
        return _run_kinopoisk_review(args)
    if args.command == "sync-kinopoisk-ratings":
        return _run_sync_kinopoisk(args)
    if args.command == "import-imdb-ratings":
        return _run_import_imdb_ratings(args)
    if args.command == "fetch-wikidata-kinopoisk":
        return _run_fetch_wikidata(args)
    if args.command == "indexnow":
        return _run_indexnow(args)
    if args.command == "metrics":
        return _run_metrics(args)
    if args.command == "bench-recommendations":
        return _run_bench(args)
    if args.command == "enrich-movies":
        return _run_enrich(args)
    if args.command == "fill-russian-names":
        return _run_fill_russian_names(args)
    if args.command == "sync-catalog":
        return _run_sync_catalog(args)
    if args.command == "sync-watch-providers":
        return _run_sync_watch_providers(args)
    if args.command == "migrate":
        return _run_migrate(args)
    if args.command == "upload-backup":
        return _run_upload_backup(args)
    if args.command == "rotate-backups":
        return _run_rotate_backups(args)
    if args.command == "serve":
        return _run_serve(args)
    return 0
