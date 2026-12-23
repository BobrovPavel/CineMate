"""Russian names of people (from Wikidata) and franchises (from TMDB), filled in batches.

Only Cyrillic names are stored. A person or franchise with no Russian name is not an error: it
keeps ``name_ru`` empty and is looked up again only after ``retry_days``, so a repeated run
asks for the missing ones, not for the same misses over and over.
"""

import time
from collections.abc import Callable, Mapping
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta

from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from cinemate.db.models import Collection, Person
from cinemate.db.text import fit, is_cyrillic_name
from cinemate.tmdb import DEFAULT_WORKERS, TmdbClient, TmdbError
from cinemate.wikidata import NAMES_BATCH, PAUSE, fetch_russian_names

DEFAULT_RETRY_DAYS = 90
COLLECTION_BATCH = 200

FetchNames = Callable[[list[int]], Mapping[int, str]]


@dataclass(frozen=True)
class NamesStats:
    checked: int  # looked up in this run
    filled: int  # of them, got a Russian name
    failed: int = 0  # lookups that raised an error; looked up again next run


@dataclass(frozen=True)
class NamesCoverage:
    people: int
    people_ru: int
    collections: int
    collections_ru: int


def _due(model, retry_days: int):
    cutoff = datetime.now(UTC) - timedelta(days=retry_days)
    return (
        model.name_ru.is_(None),
        or_(model.name_ru_checked_at.is_(None), model.name_ru_checked_at < cutoff),
    )


def fill_people_names(
    session: Session,
    fetch: FetchNames = fetch_russian_names,
    limit: int | None = None,
    retry_days: int = DEFAULT_RETRY_DAYS,
    pause: float = PAUSE,
    sleep: Callable[[float], None] = time.sleep,
    report: Callable[[str], None] | None = None,
) -> NamesStats:
    """Fill ``Person.name_ru`` for people without one that were not looked up recently.

    ``fetch`` maps a batch of TMDB person ids to labels (default: Wikidata). Commits after each
    batch; an error from ``fetch`` propagates, leaving earlier batches saved.
    """
    ids = list(
        session.scalars(
            select(Person.id).where(*_due(Person, retry_days)).order_by(Person.id).limit(limit)
        )
    )
    checked = filled = 0
    for start in range(0, len(ids), NAMES_BATCH):
        if start:
            sleep(pause)
        batch = ids[start : start + NAMES_BATCH]
        labels = fetch(batch)
        now = datetime.now(UTC)
        for person in session.scalars(select(Person).where(Person.id.in_(batch))):
            label = labels.get(person.id)
            if is_cyrillic_name(label):
                person.name_ru = fit(Person.name_ru, label.strip())
                filled += 1
            person.name_ru_checked_at = now
            checked += 1
        session.commit()
        if report is not None:
            report(f"people checked: {checked}/{len(ids)}, with a Russian name: {filled}")
    return NamesStats(checked, filled)


def fill_collection_names(
    session: Session,
    client: TmdbClient,
    limit: int | None = None,
    retry_days: int = DEFAULT_RETRY_DAYS,
    workers: int = DEFAULT_WORKERS,
    report: Callable[[str], None] | None = None,
) -> NamesStats:
    """Fill ``Collection.name_ru`` from TMDB (``/collection/{id}?language=ru-RU``).

    TMDB returns the English name when there is no translation; a name that is not Cyrillic is
    not stored. A TMDB error counts as failed and the collection is not marked as looked up.
    """
    ids = list(
        session.scalars(
            select(Collection.id)
            .where(*_due(Collection, retry_days))
            .order_by(Collection.id)
            .limit(limit)
        )
    )

    def lookup(collection_id: int) -> tuple[int, str | None, bool]:
        try:
            return collection_id, client.fetch_collection_name_ru(collection_id), True
        except TmdbError:
            return collection_id, None, False

    checked = filled = failed = 0
    with ThreadPoolExecutor(max_workers=workers) as pool:
        for start in range(0, len(ids), COLLECTION_BATCH):
            batch = ids[start : start + COLLECTION_BATCH]
            results = {cid: (name, ok) for cid, name, ok in pool.map(lookup, batch)}
            now = datetime.now(UTC)
            for collection in session.scalars(select(Collection).where(Collection.id.in_(batch))):
                name, ok = results[collection.id]
                if not ok:
                    failed += 1
                    continue
                if is_cyrillic_name(name):
                    collection.name_ru = fit(Collection.name_ru, name)
                    filled += 1
                collection.name_ru_checked_at = now
                checked += 1
            session.commit()
            if report is not None:
                report(
                    f"collections checked: {checked + failed}/{len(ids)}, "
                    f"with a Russian name: {filled}"
                )
    return NamesStats(checked, filled, failed)


def names_coverage(session: Session) -> NamesCoverage:
    """How many people and franchises have a Russian name."""

    def count(model, *where) -> int:
        return session.scalar(select(func.count()).select_from(model).where(*where)) or 0

    return NamesCoverage(
        count(Person),
        count(Person, Person.name_ru.is_not(None)),
        count(Collection),
        count(Collection, Collection.name_ru.is_not(None)),
    )
