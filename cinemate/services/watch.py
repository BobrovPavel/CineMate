"""Where to watch a movie in a country: the data of ``cinemate.db.watch`` ready for the API.

TMDB's condition: the source (``SOURCE``, JustWatch) is named next to the data. TMDB gives no
direct links into the services, only the movie's page on TMDB where they are listed.
"""

from dataclasses import dataclass, field
from datetime import datetime

from sqlalchemy import select
from sqlalchemy.orm import Session

from cinemate.db.models import Movie, MovieWatch, WatchProvider

SOURCE = "JustWatch"
#: The kinds of access in the order they are shown.
KINDS = ("subscription", "free", "ads", "rent", "buy")

#: ISO 3166-1 alpha-2: the countries ``?country=`` accepts.
_COUNTRY_CODES = """
AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO
BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ
DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP
GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG
KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML
MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE
PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL
SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM
US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW
"""
COUNTRIES = frozenset(_COUNTRY_CODES.split())


@dataclass(frozen=True)
class WatchService:
    id: int
    name: str
    logo_path: str | None


@dataclass(frozen=True)
class WatchOptions:
    """Where a movie can be watched in ``country``; every list is empty without data."""

    country: str
    link: str | None  # the movie's page on TMDB, which lists the services
    checked_at: datetime | None
    kinds: dict[str, list[WatchService]] = field(default_factory=dict)


def normalize_country(code: str) -> str | None:
    """The upper-case code, or ``None`` when it is not an ISO 3166-1 country."""
    code = code.strip().upper()
    return code if code in COUNTRIES else None


def tmdb_watch_link(movie: Movie, country: str) -> str | None:
    if movie.tmdb_type is None or movie.tmdb_id is None:
        return None
    return f"https://www.themoviedb.org/{movie.tmdb_type}/{movie.tmdb_id}/watch?locale={country}"


def watch_options(session: Session, movie: Movie, country: str) -> WatchOptions:
    """Services of ``movie`` in ``country`` (an upper-case code that passed
    ``normalize_country``), by kind, in the directory's display order."""
    row = session.get(MovieWatch, movie.id)
    kinds: dict[str, list[WatchService]] = {kind: [] for kind in KINDS}
    found = (row.providers or {}).get(country) if row is not None else None
    if isinstance(found, dict):
        wanted = {i for kind in KINDS for i in found.get(kind) or [] if isinstance(i, int)}
        directory = {
            p.id: p
            for p in session.scalars(select(WatchProvider).where(WatchProvider.id.in_(wanted)))
        }
        for kind in KINDS:
            services = [
                directory[i] for i in dict.fromkeys(found.get(kind) or []) if i in directory
            ]
            services.sort(key=lambda p: (p.display_priority, p.name, p.id))
            kinds[kind] = [WatchService(p.id, p.name, p.logo_path) for p in services]
    return WatchOptions(
        country=country,
        link=tmdb_watch_link(movie, country),
        checked_at=row.checked_at if row is not None else None,
        kinds=kinds,
    )
