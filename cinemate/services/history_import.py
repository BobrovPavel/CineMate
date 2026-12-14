"""Import of a user's rating history from IMDb (``ratings.csv``) and Letterboxd (ZIP or CSV).

Parsing is strict and bounded (size, rows); from a Letterboxd ZIP only ``ratings.csv`` and
``watched.csv`` are opened (``profile.csv`` holds an email). The file is never written to disk.
Matching and writing run in the background in :func:`run_import`, which reports progress through
the ``ImportJob`` row.
"""

import csv
import io
import logging
import re
import zipfile
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta

from sqlalchemy import and_, func, or_, select
from sqlalchemy.orm import Session, sessionmaker

from cinemate.binarize import Binarizer, MovieLensBinarizer, RelativeMeanBinarizer
from cinemate.db.catalog import find_movie
from cinemate.db.matrix_store import MatrixStore
from cinemate.db.models import Event, ImportJob, Movie, Rating, SeenMark, User
from cinemate.db.ratings_import import _import, _Lookup
from cinemate.ratings_csv import CSV_MIN_RATINGS, CsvRow
from cinemate.services.search import _like_escape, _normalized_column, normalize_query
from cinemate.tmdb import TmdbClient, TmdbError

logger = logging.getLogger(__name__)

SOURCES = ("imdb", "letterboxd")
MAX_BYTES = 10 * 1024 * 1024
MAX_ROWS = 20_000
MAX_PER_DAY = 3
UNMATCHED_LIMIT = 500
PROGRESS_EVERY = 25

# fixed thresholds for fewer than ``CSV_MIN_RATINGS`` ratings: (like from, dislike up to)
THRESHOLDS = {"imdb": (7.0, 4.0), "letterboxd": (3.5, 2.0)}
_ZIP_FILES = ("ratings.csv", "watched.csv")
_IMDB_ID = re.compile(r"tt\d+")


class UploadTooLarge(ValueError):
    """The file has too many bytes or rows (HTTP 413)."""


@dataclass(frozen=True)
class HistoryItem:
    """A film of the file: ``score`` is on the source's scale, ``None`` = watched, not rated."""

    title: str | None
    year: int | None
    imdb_id: str | None
    score: float | None


@dataclass(frozen=True)
class ParsedUpload:
    source: str
    items: list[HistoryItem]


def _decode(data: bytes) -> str:
    try:
        return data.decode("utf-8-sig")
    except UnicodeDecodeError:
        raise ValueError("the file is not UTF-8 text") from None


def _read_csv(data: bytes, name: str) -> tuple[dict[str, int], list[tuple[int, list[str]]]]:
    """Header (lower-cased name -> column) and the non-empty rows with their line numbers."""
    reader = csv.reader(io.StringIO(_decode(data), newline=""))
    try:
        header = next(reader)
    except StopIteration:
        raise ValueError(f"{name}: the file is empty") from None
    except csv.Error as exc:
        raise ValueError(f"{name}: broken CSV ({exc})") from None
    columns = {title.strip().lower(): i for i, title in enumerate(header)}
    rows: list[tuple[int, list[str]]] = []
    try:
        for row in reader:
            if not any(cell.strip() for cell in row):
                continue
            if len(rows) >= MAX_ROWS:
                raise UploadTooLarge(f"more than {MAX_ROWS} rows")
            rows.append((reader.line_num, row))
    except csv.Error as exc:
        raise ValueError(f"{name}: broken CSV near line {reader.line_num} ({exc})") from None
    return columns, rows


def _cell(row: list[str], columns: dict[str, int], name: str) -> str:
    index = columns.get(name)
    return row[index].strip() if index is not None and index < len(row) else ""


def _year(text: str, line: int, name: str) -> int | None:
    if not text:
        return None
    try:
        return int(text)
    except ValueError:
        raise ValueError(f"{name} line {line}: year must be an integer") from None


def parse_imdb(data: bytes) -> list[HistoryItem]:
    """Rows of an IMDb ``ratings.csv``: ``Const`` (``tt…``) and ``Your Rating`` (1-10)."""
    columns, rows = _read_csv(data, "ratings.csv")
    for column in ("const", "your rating"):
        if column not in columns:
            raise ValueError(f"missing required column: {column}")
    latest: dict[str, HistoryItem] = {}
    for line, row in rows:
        const = _cell(row, columns, "const")
        if not _IMDB_ID.fullmatch(const):
            raise ValueError(f"line {line}: Const must look like tt1234567")
        try:
            score = int(_cell(row, columns, "your rating"))
        except ValueError:
            raise ValueError(f"line {line}: Your Rating must be an integer from 1 to 10") from None
        if not 1 <= score <= 10:
            raise ValueError(f"line {line}: Your Rating must be an integer from 1 to 10")
        title = _cell(row, columns, "title") or None
        year = _year(_cell(row, columns, "year"), line, "ratings.csv")
        latest[const] = HistoryItem(title, year, const, float(score))
    return list(latest.values())


def parse_letterboxd(ratings: bytes | None, watched: bytes | None) -> list[HistoryItem]:
    """``ratings.csv`` (Name, Year, Rating 0.5-5) plus ``watched.csv`` (films without a rating)."""
    items: dict[tuple[str, int | None], HistoryItem] = {}
    for data, name in ((ratings, "ratings.csv"), (watched, "watched.csv")):
        if data is None:
            continue
        columns, rows = _read_csv(data, name)
        if "name" not in columns:
            raise ValueError(f"{name}: missing required column: name")
        if name == "ratings.csv" and "rating" not in columns:
            raise ValueError(f"{name}: missing required column: rating")
        for line, row in rows:
            title = _cell(row, columns, "name")
            if not title:
                raise ValueError(f"{name} line {line}: Name is empty")
            year = _year(_cell(row, columns, "year"), line, name)
            text = _cell(row, columns, "rating") if name == "ratings.csv" else ""
            score = None
            if text:
                try:
                    score = float(text)
                except ValueError:
                    raise ValueError(f"{name} line {line}: Rating must be a number") from None
                if not 0.5 <= score <= 5:
                    raise ValueError(f"{name} line {line}: Rating must be from 0.5 to 5")
            key = (title.casefold(), year)
            known = items.get(key)
            if known is None or (known.score is None and score is not None):
                items[key] = HistoryItem(title, year, None, score)
    if len(items) > MAX_ROWS:
        raise UploadTooLarge(f"more than {MAX_ROWS} rows")
    return list(items.values())


def _zip_members(data: bytes) -> tuple[bytes | None, bytes | None]:
    """The bytes of ``ratings.csv`` and ``watched.csv`` of the archive; nothing else is opened."""
    try:
        archive = zipfile.ZipFile(io.BytesIO(data))
    except zipfile.BadZipFile:
        raise ValueError("the file is not a valid ZIP archive") from None
    found: dict[str, bytes] = {}
    with archive:
        by_name = {info.filename.casefold(): info for info in archive.infolist()}
        for name in _ZIP_FILES:
            info = by_name.get(name)
            if info is None:
                continue
            if info.file_size > MAX_BYTES:
                raise UploadTooLarge(f"{name} is larger than {MAX_BYTES // (1024 * 1024)} MB")
            try:
                with archive.open(info) as member:
                    content = member.read(MAX_BYTES + 1)  # the declared size may lie
            except (zipfile.BadZipFile, RuntimeError, OSError, EOFError) as exc:
                raise ValueError(f"{name}: the archive entry cannot be read ({exc})") from None
            if len(content) > MAX_BYTES:
                raise UploadTooLarge(f"{name} is larger than {MAX_BYTES // (1024 * 1024)} MB")
            found[name] = content
    return found.get("ratings.csv"), found.get("watched.csv")


def parse_upload(data: bytes, source: str | None = None) -> ParsedUpload:
    """Parse an uploaded file; the format is detected, ``source`` (if given) must agree.

    ``ValueError`` (HTTP 422) for an unreadable or unknown file, ``UploadTooLarge`` (413) over
    the limits.
    """
    if source is not None and source not in SOURCES:
        raise ValueError(f"source must be one of {SOURCES}")
    if len(data) > MAX_BYTES:
        raise UploadTooLarge(f"the file is larger than {MAX_BYTES // (1024 * 1024)} MB")
    if not data.strip():
        raise ValueError("the file is empty")
    if data[:2] == b"PK":
        if source == "imdb":
            raise ValueError("a ZIP archive is a Letterboxd export, not IMDb")
        ratings, watched = _zip_members(data)
        if ratings is None and watched is None:
            raise ValueError("the archive has neither ratings.csv nor watched.csv")
        items = parse_letterboxd(ratings, watched)
        detected = "letterboxd"
    else:
        first = _decode(data).strip().splitlines()[0].lower()
        if "const" in first:
            detected, items = "imdb", parse_imdb(data)
        elif "name" in first and "rating" in first:
            detected, items = "letterboxd", parse_letterboxd(data, None)
        else:
            raise ValueError("unknown file: expected IMDb ratings.csv or Letterboxd ratings.csv")
    if source is not None and source != detected:
        raise ValueError(f"the file is a {detected} export, not {source}")
    if not items:
        raise ValueError("no films found in the file")
    return ParsedUpload(detected, items)


def recent_jobs(session: Session, user: User, now: datetime | None = None) -> int:
    """How many imports the user started in the last 24 hours."""
    cutoff = (now or datetime.now(UTC)) - timedelta(days=1)
    return (
        session.scalar(
            select(func.count())
            .select_from(ImportJob)
            .where(ImportJob.user_id == user.id, ImportJob.created_at >= cutoff)
        )
        or 0
    )


def create_job(session: Session, user: User, parsed: ParsedUpload) -> ImportJob:
    """Add a pending job for the parsed file; only flushes."""
    job = ImportJob(user_id=user.id, source=parsed.source, total=len(parsed.items), unmatched=[])
    session.add(job)
    session.flush()
    return job


def make_binarizer(parsed: ParsedUpload, user_id: int) -> Binarizer:
    """Relative to the personal mean from 20 ratings, else the fixed thresholds of the source."""
    scores = [item.score for item in parsed.items if item.score is not None]
    if len(scores) >= CSV_MIN_RATINGS:
        return RelativeMeanBinarizer({user_id: sum(scores) / len(scores)})
    like, dislike = THRESHOLDS[parsed.source]
    return MovieLensBinarizer(like, dislike)


def _catalog_by_title(session: Session, title: str, year: int) -> list[int]:
    """Ids of catalog movies of ``year`` whose title, original or Russian title equals ``title``
    after normalisation (the ``LIKE`` lets PostgreSQL use the trigram indexes)."""
    query = normalize_query(title)
    if not query:
        return []
    pattern = f"%{_like_escape(query)}%"
    names = [_normalized_column(c) for c in (Movie.title, Movie.original_title, Movie.title_ru)]
    same = or_(*(and_(n.like(pattern, escape="\\"), n == query) for n in names))
    return list(session.scalars(select(Movie.id).where(Movie.year == year, same).limit(3)))


def _match(
    session: Session, lookup: _Lookup, source: str, item: HistoryItem
) -> tuple[int | None, str | None]:
    """``(movie_id, None)`` for a confident match, else ``(None, reason)``."""
    if source == "imdb":
        movie = find_movie(session, ids={"imdb": item.imdb_id})
        if movie is None:
            movie = session.scalar(select(Movie).where(Movie.imdb_id == item.imdb_id))
        if movie is None and lookup.enabled:
            pair = lookup.find(item.imdb_id)
            movie = _import(session, lookup.client, pair) if pair is not None else None
        return (movie.id, None) if movie is not None else (None, "not_found")
    if item.year is None or not item.title:
        return None, "no_year"
    ids = _catalog_by_title(session, item.title, item.year)
    if len(ids) > 1:
        return None, "ambiguous"
    if ids:
        return ids[0], None
    if lookup.enabled:
        row = CsvRow(user_id=0, user_rating=1, title_original=item.title, year=item.year)
        pair = lookup.search(row)
        movie = _import(session, lookup.client, pair) if pair is not None else None
        if movie is not None:
            return movie.id, None
    return None, "not_found"


def run_import(
    session_factory: sessionmaker,
    job_id: int,
    parsed: ParsedUpload,
    client: TmdbClient | None,
    store: MatrixStore | None,
) -> None:
    """Match the films, write ratings and seen marks, update the job; never raises.

    Existing ratings and seen marks of the user are kept. A failure marks the job ``failed``.
    """
    try:
        with session_factory() as session:
            _run(session, session.get(ImportJob, job_id), parsed, client, store)
    except Exception:
        logger.exception("import job %s failed", job_id)
        with session_factory() as session:
            job = session.get(ImportJob, job_id)
            if job is not None:
                job.status = "failed"
                job.error = "import failed"
                job.finished_at = datetime.now(UTC)
                session.commit()


def _run(
    session: Session,
    job: ImportJob,
    parsed: ParsedUpload,
    client: TmdbClient | None,
    store: MatrixStore | None,
) -> None:
    user = session.get(User, job.user_id)
    job.status = "running"
    session.commit()
    lookup = _Lookup(session, client)
    matched: dict[int, HistoryItem] = {}  # movie id -> its first item
    unmatched: list[dict] = []
    for done, item in enumerate(parsed.items, start=1):
        try:
            movie_id, reason = _match(session, lookup, parsed.source, item)
        except TmdbError:
            movie_id, reason = None, "tmdb_error"
        if movie_id is None:
            job.not_found += 1
            if len(unmatched) < UNMATCHED_LIMIT:
                unmatched.append(
                    {"title": item.title or item.imdb_id, "year": item.year, "reason": reason}
                )
        else:
            job.found += 1
            matched.setdefault(movie_id, item)
        job.processed = done
        if done % PROGRESS_EVERY == 0:
            job.unmatched = list(unmatched)
            session.commit()
    job.unmatched = unmatched

    rated = set(session.scalars(select(Rating.movie_id).where(Rating.user_id == user.id)))
    marked = set(session.scalars(select(SeenMark.movie_id).where(SeenMark.user_id == user.id)))
    binarizer = make_binarizer(parsed, user.id)
    ratings = marks = 0
    for movie_id, item in matched.items():
        if movie_id in rated:
            job.already_rated += 1
            continue
        value = binarizer.binarize(item.score, user.id) if item.score is not None else None
        if value is not None:
            session.add(Rating(user_id=user.id, movie_id=movie_id, value=value))
            ratings += 1
        elif movie_id not in marked:
            session.add(SeenMark(user_id=user.id, movie_id=movie_id, type="watched"))
            marks += 1
    job.imported = ratings + marks
    job.status = "done"
    job.finished_at = datetime.now(UTC)
    session.add(
        Event(
            user_id=user.id,
            session_id=f"import-{job.id}",
            type="ratings_imported",
            payload={
                "source": parsed.source,
                "rows": len(parsed.items),
                "found": job.found,
                "imported": job.imported,
            },
        )
    )
    session.commit()
    if store is not None and ratings:
        store.invalidate(user.pool)
