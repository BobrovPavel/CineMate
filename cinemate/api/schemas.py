"""Pydantic request/response models of the HTTP API."""

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field, PositiveInt, StrictInt, field_validator, model_validator


class SessionOut(BaseModel):
    user_id: int
    pool: str


class MeOut(BaseModel):
    user_id: int
    pool: str
    rated_count: int
    saved: bool = False


class PoolIn(BaseModel):
    pool: Literal["ru", "world"]


class LanguageIn(BaseModel):
    lang: str = Field(min_length=2, max_length=8)


class SavePromptIn(BaseModel):
    action: str
    reason: str


class ProfileItem(BaseModel):
    movie_id: int
    title: str
    title_ru: str | None
    year: int | None
    poster_path: str | None
    value: int
    genres: list[str]
    genres_ru: list[str]


class ProfileOut(BaseModel):
    items: list[ProfileItem]
    saved: bool
    providers: list[str]
    # OAuth sign-in methods this person may use: configured ones of this person's pool
    oauth_providers: list[str] = []


class LinkOut(BaseModel):
    token: str


class LoginIn(BaseModel):
    token: str = Field(min_length=16, max_length=256)


class EmailRequestIn(BaseModel):
    email: str = Field(min_length=1, max_length=320)


class PasskeyIn(BaseModel):
    credential: dict


class OkOut(BaseModel):
    ok: bool


class ShowcasePosterOut(BaseModel):
    movie_id: int
    poster_path: str


class ShowcaseOut(BaseModel):
    posters: list[ShowcasePosterOut]
    ratings_count: int
    movies_count: int


class SimilarMovieOut(BaseModel):
    movie_id: int
    title: str
    title_ru: str | None
    year: int | None
    poster_path: str | None
    percent: int  # «понравился N % тех, кому понравился X»
    viewers: int  # сколько зрителей поставили лайк и X, и этому фильму


class SimilarOut(BaseModel):
    movie_id: int
    liked_by: int
    items: list[SimilarMovieOut]


class OnboardingCard(BaseModel):
    movie_id: int
    title: str
    title_ru: str | None
    year: int | None
    poster_path: str | None
    genres: list[str]
    genres_ru: list[str]


class MovieCard(BaseModel):
    id: int
    title: str
    title_ru: str | None
    original_title: str | None
    year: int | None
    overview: str | None
    overview_lang: Literal["en", "ru"] | None = None  # language of ``overview``
    poster_path: str | None
    genres: list[str]
    genres_ru: list[str]
    runtime: int | None


class PersonOut(BaseModel):
    id: int
    name: str


class CastOut(BaseModel):
    id: int
    name: str
    character: str | None
    profile_path: str | None


class RatingSourceOut(BaseModel):
    source: str
    label: str
    value: float
    scale: Literal["10", "%"]
    votes: int | None
    url: str | None


class FranchiseMovieOut(BaseModel):
    """A film of the franchise block; ``current`` marks the movie of the page."""

    id: int
    type: Literal["movie", "tv"]
    title: str
    title_en: str
    original_title: str | None
    year: int | None
    poster_path: str | None
    current: bool


class FranchiseOut(BaseModel):
    """The public films of the movie's collection, by release year."""

    id: int
    name: str
    movies: list[FranchiseMovieOut]


class MovieDetail(MovieCard):
    """The movie page: the card plus titles by language, credits, ratings and the user's reaction.

    ``countries`` are ISO 3166-1 codes (the frontend names them); ``budget`` and ``revenue``
    are set only for movies and only when above 0.
    """

    display_title: str
    second_title: str | None
    type: Literal["movie", "tv"]
    number_of_seasons: int | None
    number_of_episodes: int | None
    tagline: str | None
    tagline_lang: Literal["en", "ru"] | None = None  # language of ``tagline``
    certification: str | None
    keywords: list[str]
    studios: list[str]
    countries: list[str]
    collection: str | None
    franchise: FranchiseOut | None = None  # public films of the collection, by year
    budget: int | None
    revenue: int | None
    directors: list[PersonOut]
    writers: list[PersonOut]
    producers: list[PersonOut]
    composers: list[PersonOut]
    creators: list[PersonOut]
    cast: list[CastOut]
    ratings: list[RatingSourceOut]
    user_value: Literal[1, -1] | None
    user_mark: Literal["not_seen", "watched", "not_interested", "want"] | None


class BecauseOf(BaseModel):
    movie_id: int
    title: str
    title_ru: str | None


class BecauseTaste(BaseModel):
    kind: str
    id: str
    name: str
    name_ru: str


class Twin(BaseModel):
    common: int
    of: int


class CollectionOut(BaseModel):
    """Franchise of a recommended movie; ``mode`` is first | next | best, ``rated_parts`` the
    numbers of the parts the user has seen (for ``next``)."""

    id: int
    name: str
    parts: int
    unseen: int
    mode: Literal["first", "next", "best"] = "best"
    rated_parts: list[int] = []


class RecommendationItem(BaseModel):
    movie: MovieCard
    score: float
    liked_by: int
    because_of: list[BecauseOf]
    because_taste: BecauseTaste | None = None
    twin: Twin | None = None
    collection: CollectionOut | None = None
    ratings: list[RatingSourceOut] = []
    type: Literal["movie", "tv"] = "movie"


class GenreOptionOut(BaseModel):
    id: int
    name: str
    name_ru: str


class FeedOptionsOut(BaseModel):
    """Filter values offered to the user: genres and types with at least 10 movies left."""

    genres: list[GenreOptionOut] = []
    types: list[Literal["movie", "tv"]] = []


class RecommendationsOut(BaseModel):
    strategy: Literal["collaborative", "fallback"]
    session_id: str
    items: list[RecommendationItem]
    next_offset: int = 0
    has_more: bool = False
    options: FeedOptionsOut = FeedOptionsOut()


class RatingIn(BaseModel):
    movie_id: int
    value: StrictInt
    session_id: str | None = None

    @field_validator("value")
    @classmethod
    def _plus_or_minus_one(cls, value: int) -> int:
        if value not in (1, -1):
            raise ValueError("value must be 1 or -1")
        return value


class SeenIn(BaseModel):
    movie_id: int
    type: Literal["not_seen", "watched", "not_interested"]
    session_id: str | None = None


class ClearRatingIn(BaseModel):
    mark: Literal["watched", "not_interested"]


class ReactionOut(BaseModel):
    """What the current user did with one movie: a rating and/or a mark (see ``GET /reactions``)."""

    movie_id: int
    user_value: Literal[1, -1] | None = None
    user_mark: Literal["want", "watched", "not_interested"] | None = None


class WatchlistIn(BaseModel):
    movie_id: int
    session_id: str | None = None


class WatchlistItem(BaseModel):
    """A movie of the "Буду смотреть" list; titles and genres in both languages."""

    movie_id: int
    title: str
    title_ru: str | None
    year: int | None
    poster_path: str | None
    genres: list[str]
    genres_ru: list[str]
    added_at: datetime | None


class WriteOut(BaseModel):
    ok: bool
    rated_count: int


class SearchResultOut(BaseModel):
    tmdb_type: Literal["movie", "tv"]
    tmdb_id: int
    title: str
    original_title: str | None
    year: int | None
    poster_path: str | None
    movie_id: int | None
    user_value: int | None
    wanted: bool = False
    ratings: list[RatingSourceOut]


class TitlesPageOut(BaseModel):
    """A page of ``/search/titles``: ``items`` look like the results of ``/search``."""

    total: int
    page: int
    pages: int
    page_size: int
    sort: str  # the order applied; ``relevance`` for a text search
    sorts: list[str]  # the orders worth offering (empty for a text search)
    items: list[SearchResultOut]


class ResolveIn(BaseModel):
    tmdb_type: Literal["movie", "tv"]
    tmdb_id: PositiveInt


class CategoryPrefIn(BaseModel):
    kind: Literal["collection", "studio", "genre", "anime"]
    key: str = Field(min_length=1, max_length=64)
    show: bool | None = None
    mode: Literal["show", "hide", "auto"] | None = None

    @model_validator(mode="after")
    def _one_of_show_or_mode(self) -> "CategoryPrefIn":
        if (self.show is None) == (self.mode is None):
            raise ValueError("give either show or mode")
        return self

    @property
    def effective_mode(self) -> str:
        """``show: true`` is mode ``show``, ``show: false`` is ``auto`` (the rule decides)."""
        if self.mode is not None:
            return self.mode
        return "show" if self.show else "auto"


class CategoryPrefOut(BaseModel):
    """A category moved down in the feed by the rule or by hand; ``disliked`` of ``rated`` is
    the "N of N". Categories that are not moved down are not listed."""

    kind: Literal["collection", "studio", "genre", "anime"]
    key: str
    name: str
    name_ru: str
    disliked: int
    rated: int
    state: Literal["hidden", "hidden_manual"]


class CategoryMovieOut(BaseModel):
    """A movie the user rated inside a category; titles as in ``ProfileItem``."""

    movie_id: int
    title: str
    title_ru: str | None
    year: int | None
    poster_path: str | None
    value: int


class ImportUnmatchedOut(BaseModel):
    title: str | None
    year: int | None
    reason: Literal["not_found", "ambiguous", "no_year", "tmdb_error"]


class ImportJobOut(BaseModel):
    """Progress and result of an import; ``unmatched`` is cut to the first 500 items."""

    id: int
    source: Literal["imdb", "letterboxd"]
    status: Literal["pending", "running", "done", "failed"]
    total: int
    processed: int
    found: int
    not_found: int
    imported: int
    already_rated: int
    unmatched: list[ImportUnmatchedOut]
    error: str | None


class PublicPerson(BaseModel):
    id: int
    name: str  # English: the address slug of the person page is built from it
    profile_path: str | None = None


class PublicCinemate(BaseModel):
    """Our own rating in the pool of the page language (only with enough ratings)."""

    like_percent: float
    ratings_count: int


class PublicKeyword(BaseModel):
    id: int
    name: str  # English: the address slug of the keyword page is built from it


class PublicMovieOut(BaseModel):
    """A movie for the open page: no personal fields (no reaction, no marks, no session)."""

    id: int
    public: bool
    lang: Literal["en", "ru"]
    type: Literal["movie", "tv"]
    title: str  # in the language of the version
    second_title: str | None
    title_en: str
    original_title: str | None
    year: int | None
    genres: list[str]
    runtime: int | None
    countries: list[str]
    directors: list[PublicPerson]
    cast: list[PublicPerson]
    poster_path: str | None
    overview: str | None
    overview_lang: Literal["en", "ru"] | None = None  # language of ``overview``
    tagline: str | None
    tagline_lang: Literal["en", "ru"] | None = None  # language of ``tagline``
    ratings: list[RatingSourceOut]
    cinemate: PublicCinemate | None
    imdb_id: str | None
    tmdb_url: str | None
    wikidata_id: str | None
    updated_at: datetime | None
    similar_liked_by: int
    similar: list[SimilarMovieOut]
    similar_page: bool = False  # the movie has a «Movies like X» page
    certification: str | None = None  # age rating of the page country (RU for ru, else US)
    franchise: FranchiseOut | None = None  # None: no collection or under two public films
    keywords: list[PublicKeyword] = []  # up to 8 indexable keywords, English version only


class PublicSimilarItem(BaseModel):
    id: int
    type: Literal["movie", "tv"]
    title: str
    title_en: str
    original_title: str | None
    year: int | None
    poster_path: str | None
    percent: int  # «понравился N % тех, кому понравился X»
    viewers: int
    ratings: list[RatingSourceOut]
    similar_page: bool = False  # this movie has a «Movies like X» page too


class PublicSimilarPageOut(BaseModel):
    """The landing page «Movies like X»: the movie and 10–20 movies viewers of its taste liked."""

    id: int
    lang: Literal["en", "ru"]
    type: Literal["movie", "tv"]
    title: str
    title_en: str
    original_title: str | None
    year: int | None
    liked_by: int
    items: list[PublicSimilarItem]


class PublicSitemapItem(BaseModel):
    id: int
    title: str
    original_title: str | None
    lastmod: datetime | None


class PublicPersonMovie(BaseModel):
    """A film of a person's page; ``role`` is the character (acting) or ``director``/``creator``."""

    id: int
    type: Literal["movie", "tv"]
    title: str
    title_en: str
    original_title: str | None
    year: int | None
    poster_path: str | None
    role: str | None
    cinemate: PublicCinemate | None


class PublicPersonOut(BaseModel):
    id: int
    public: bool
    lang: Literal["en", "ru"]
    name: str
    second_name: str | None
    profile_path: str | None
    actor: list[PublicPersonMovie]
    director: list[PublicPersonMovie]


class PublicPersonSitemapItem(BaseModel):
    id: int
    name: str


class PublicNamesOut(BaseModel):
    id: int
    public: bool
    title: str
    original_title: str | None


class WatchServiceOut(BaseModel):
    id: int
    name: str
    logo_path: str | None


class WatchOut(BaseModel):
    """Where to watch a movie in a country; ``source`` must be shown next to the data."""

    country: str
    source: str
    link: str | None
    checked_at: datetime | None
    subscription: list[WatchServiceOut]
    free: list[WatchServiceOut]
    ads: list[WatchServiceOut]
    rent: list[WatchServiceOut]
    buy: list[WatchServiceOut]


class CatalogItemOut(BaseModel):
    id: int
    type: Literal["movie", "tv"]
    title: str
    title_en: str
    original_title: str | None
    year: int | None
    poster_path: str | None
    ratings: list[RatingSourceOut]
    cinemate: PublicCinemate | None


class CatalogKeywordOut(BaseModel):
    """The TMDB keyword a selection is made by (English only); ``indexable`` from 20 movies."""

    id: int
    name: str
    count: int
    indexable: bool


class PublicKeywordSitemapItem(BaseModel):
    id: int
    name: str


class CatalogPageOut(BaseModel):
    """One page of a selection. ``highlights`` are the movies CineMate viewers liked most (up to
    three; ``highlights_by`` is ``cinemate``, or ``popularity`` when too few ratings exist)."""

    lang: Literal["en", "ru"]
    total: int
    page: int
    pages: int
    page_size: int
    sort: str  # the order applied: may differ from the one asked for
    sorts: list[str]  # the orders worth offering for this selection
    items: list[CatalogItemOut]
    highlights: list[CatalogItemOut]
    highlights_by: Literal["cinemate", "popularity"]
    keyword: CatalogKeywordOut | None = None  # set when the selection is by a keyword


class CatalogGenreOut(BaseModel):
    id: int
    name_en: str
    name_ru: str
    count: int


class CatalogFacetsOut(BaseModel):
    """Counts over the public set. ``genre_year`` and ``genre_country`` list only the pairs with
    at least ``min_indexable`` movies (the pages worth indexing)."""

    min_indexable: int
    type: Literal["movie", "tv"] | None = None  # the section counted; ``None``: films and series
    genres: list[CatalogGenreOut]
    years: list[tuple[int, int]]
    countries: list[tuple[str, int]]
    genre_year: list[tuple[int, int, int]]
    genre_country: list[tuple[int, str, int]]


class OverviewShelfOut(BaseModel):
    """A shelf of the collections page; ``key`` is also the ``sort`` of its "show all" list."""

    key: Literal["new", "liked", "imdb", "popular"]
    items: list[CatalogItemOut]


class OverviewPosterOut(BaseModel):
    id: int
    poster_path: str


class OverviewGenreOut(BaseModel):
    id: int
    name_en: str
    name_ru: str
    count: int
    posters: list[OverviewPosterOut]  # up to two well-known movies, never shown on another tile


class CatalogOverviewOut(BaseModel):
    """Shelves and genre tiles of ``/movies`` or ``/series`` in one answer."""

    lang: Literal["en", "ru"]
    type: Literal["movie", "tv"]
    shelves: list[OverviewShelfOut]
    genres: list[OverviewGenreOut]


class RandomMovieOut(BaseModel):
    """The movie of "Not sure what to watch?" with what its card shows."""

    id: int
    type: Literal["movie", "tv"]
    title: str
    original_title: str | None
    year: int | None
    runtime: int | None
    genres: list[str]
    overview: str
    poster_path: str
    ratings: list[RatingSourceOut]


class RandomOut(BaseModel):
    """``movie`` is ``null`` when nothing fits the filters (``total`` is then ``0``); ``total``
    is how many movies fit them for this visitor."""

    movie: RandomMovieOut | None
    total: int


class RandomTopOut(BaseModel):
    """One of the best-known movies of the random pool, for the list under the open page."""

    id: int
    type: Literal["movie", "tv"]
    title: str  # in the page language
    title_en: str  # for the address of the movie page
    original_title: str | None
    year: int | None


class PublicRandomOut(BaseModel):
    """The open ``/random`` page: one random movie (``null`` when the pool is empty), how many
    movies the pool holds, and the ``top`` best-known of them."""

    movie: RandomMovieOut | None
    total: int
    top: list[RandomTopOut]


class RandomPagesOut(BaseModel):
    """The open pages under ``/random``: how many series the pool holds (the page
    ``/random/series``) and the film genres with a page of their own (``/random/<genre>``)."""

    series: int
    genres: list[CatalogGenreOut]
