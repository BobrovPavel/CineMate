import type { Lang } from "./locale";

const ru = {
  "meta.title": "CineMate — что посмотреть сегодня",
  "meta.description":
    "Рекомендации фильмов по вашему вкусу: пара минут онбординга — и список с объяснением.",

  "nav.label": "Основная навигация",
  "nav.recommendations": "Для вас",
  "nav.search": "Поиск",
  "nav.profile": "Профиль",
  "nav.language": "Язык интерфейса",

  "footer.data": "Данные о фильмах и оценках —",
  "footer.tmdbIntro": "Уведомление TMDB:",
  "footer.imdb":
    "Информация об оценках IMDb предоставлена IMDb (для личного и некоммерческого использования):",

  "home.title": "Что посмотреть сегодня?",
  "home.lead":
    "Оцените несколько фильмов — мы найдём людей с похожим вкусом и покажем, что им понравилось",
  "home.start": "Подобрать фильм",
  "home.toFeed": "К подборке",
  "home.note": "Без регистрации · 2 минуты",
  "home.how": "Как это работает",
  "home.step1.title": "Оцените 10 фильмов",
  "home.step1.text": "Лайк или дизлайк — по одному касанию, пару минут.",
  "home.step2.title": "Найдём людей с похожим вкусом",
  "home.step2.text": "Сравним ваши оценки с оценками других зрителей.",
  "home.step3.title": "Получите подборку с объяснением",
  "home.step3.text": "К каждому фильму — почему он попал в список.",
  "home.exampleTitle": "Так выглядит подсказка",
  "home.exampleMovie": "Фильм из вашей подборки",
  "home.exampleNote": "Пример: у каждого фильма в подборке своё объяснение.",
  "home.trust": "{ratings} оценок · {movies} фильмов",
  "home.wallLabel": "Постеры популярных фильмов",

  "ui.close": "Закрыть",
  "ui.clear": "Очистить",
  "ui.search": "Поиск",
  "ui.searchPlaceholder": "Фильм или сериал",
  "ui.undo": "Отменить",
  "ui.moreLines": "Показать полностью",
  "ui.actions": "Реакции",
  "ui.seriesBadge": "Сериал",
  "ui.errorTitle": "Что-то пошло не так",
  "ui.explainAlso": "они же высоко оценили {titles}",
  "reaction.seenShort": "Смотрел",
  "reaction.hide": "Скрыть",
  "common.loading": "Загрузка…",
  "common.retry": "Повторить",
  "poster.alt": "Постер фильма «{title}»",
  "poster.missing": "Постер отсутствует",
  "poster.none": "Нет постера",

  "reaction.like": "Нравится",
  "reaction.dislike": "Не нравится",
  "reaction.notSeen": "Не смотрел",
  "reaction.watched": "Уже смотрел",
  "reaction.notInterested": "Не интересует",

  "onboarding.progress": "{current} / {total}",
  "onboarding.skip": "Пропустить",
  "onboarding.loadError":
    "Не удалось загрузить карточки. Проверьте соединение и попробуйте ещё раз.",
  "onboarding.done": "Готово! Собираем подборку…",
  "onboarding.toRecommendations": "Перейти к рекомендациям",
  "onboarding.saveError": "Не удалось сохранить ответ. Проверьте интернет и нажмите «Повторить».",
  "onboarding.enough": "Хватит, покажи подборку",
  "onboarding.undo": "Вернуть",
  "onboarding.hint": "Свайп вправо — нравится, влево — нет",
  "onboarding.likeLabel": "НРАВИТСЯ",
  "onboarding.nopeLabel": "НЕТ",
  "onboarding.deck": "Колода карточек",

  "recommendations.title": "Для вас",
  "recommendations.fallback":
    "Пока это просто популярное — оцените ещё несколько фильмов, и подборка станет точнее.",
  "recommendations.rateMore": "Оценить фильмы",
  "recommendations.reactError":
    "Не удалось сохранить реакцию. Попробуйте ещё раз.",
  "recommendations.loadError":
    "Не удалось загрузить рекомендации. Проверьте соединение и попробуйте ещё раз.",
  "recommendations.empty": "Фильмы закончились — загляните позже.",
  "recommendations.end":
    "Это все рекомендации на сейчас. Оцените ещё фильмы — подборка обновится.",
  "recommendations.refresh": "Обновить подборку",
  "recommendations.moreError":
    "Не удалось подгрузить следующие фильмы.",
  "recommendations.buttonLabel": "{action}: {title}",
  "recommendations.showMore": "Показать больше",
  "recommendations.showLess": "Свернуть",

  "feed.basedOn": "Подобрано по {n} {ratings}",
  "feed.toastLike": "Нравится: «{title}»",
  "feed.toastDislike": "Не нравится: «{title}»",
  "feed.toastWatched": "Смотрел: «{title}»",
  "feed.toastHide": "Скрыли «{title}»",
  "feed.undoLate": "Реакция уже сохранена",
  "feed.endTitle": "Пока всё",
  "feed.endText": "Это все рекомендации на сейчас. Обновите подборку или оцените ещё фильмы.",

  "explain.liked": "Понравилось {n} {people} с похожим вкусом",
  "explain.also": "; они же высоко оценили {titles}",
  "explain.and": "и",
  "explain.taste": "Вы часто лайкаете {name}",
  "explain.twin":
    "Понравилось зрителю, у которого совпало {common} из {of} ваших лайков",
  "explain.nextPart.one": "Следующая часть: вы оценили часть {parts}",
  "explain.nextPart.many": "Следующая часть: вы оценили части {parts}",
  "collection.line": "Серия «{name}» · {n} {films}",

  "profile.title": "Ваш профиль",
  "profile.statRated": "Оценок",
  "profile.statLiked": "Нравится",
  "profile.statGenre": "Любимый жанр",
  "profile.lists": "Списки оценок",
  "profile.segAll": "Все",
  "profile.emptySegment": "В этом списке пока ничего нет.",
  "profile.open": "Открыть страницу фильма",
  "profile.itemLabel": "{title}: {value}. Изменить оценку",
  "profile.language": "Язык",
  "profile.restartTitle": "Начать заново?",
  "profile.saveError": "Не удалось изменить оценку. Попробуйте ещё раз.",
  "profile.loadError":
    "Не удалось загрузить оценки. Проверьте соединение и попробуйте ещё раз.",
  "profile.empty": "Вы пока ничего не оценили.",
  "profile.rate": "Оценить фильмы",
  "profile.changeTo": "Изменить оценку фильма «{title}» на «{value}»",
  "profile.restart": "Начать заново",
  "profile.restartConfirm": "Ваши оценки на этом устройстве будут потеряны.",
  "profile.restartCancel": "Отмена",
  "profile.restartError": "Не удалось начать заново. Попробуйте ещё раз.",

  "categories.count": "вы дизлайкнули {n} из {total}",
  "categories.show": "Показывать",
  "categories.hide": "Скрывать",
  "categories.showLabel": "Показывать категорию «{name}» в ленте",
  "categories.hideLabel": "Снова опускать категорию «{name}» в ленте",
  "categories.title": "Скрытые категории",
  "categories.hint":
    "Если вы дизлайкнули категорию целиком, её фильмы опускаются ниже в ленте. Вы можете вернуть их.",
  "categories.empty": "Пока ничего не скрыто.",
  "categories.shown": "показываем",
  "categories.hidden": "опущена ниже",
  "categories.saveError": "Не удалось сохранить выбор. Попробуйте ещё раз.",
  "categories.loadError": "Не удалось загрузить скрытые категории.",
  "categories.movies": "Оценённые фильмы категории",
  "categories.moviesLoading": "Загружаем фильмы…",
  "categories.moviesEmpty": "В этой категории пока нет оценённых фильмов.",
  "categories.moviesError": "Не удалось загрузить фильмы категории.",
  "categories.ratingError": "Не удалось сохранить оценку. Попробуйте ещё раз.",
  "categories.lifted": "правило снято: есть лайк",

  "search.title": "Поиск",
  "search.emptyTitle": "Ничего не нашли",
  "search.emptyText": "Проверьте написание или поищите по оригинальному названию.",
  "search.recent": "Недавние запросы",
  "search.removeRecent": "Убрать запрос «{query}»",
  "search.results": "Результаты поиска",
  "search.label": "Название фильма или сериала",
  "search.hint": "Введите хотя бы два символа, чтобы найти фильм или сериал.",
  "search.searching": "Ищем…",
  "search.unavailable": "Поиск недоступен: на сервере не задан ключ TMDB.",
  "search.error": "Не удалось выполнить поиск. Попробуйте ещё раз чуть позже.",
  "search.empty": "Ничего не найдено.",
  "search.saveError": "Не удалось сохранить. Попробуйте ещё раз.",
  "search.tv": "Сериал",
  "search.watched": "Смотрел",

  "movie.back": "Назад",
  "movie.loadError":
    "Не удалось загрузить фильм. Проверьте соединение и попробуйте ещё раз.",
  "movie.notFound": "Такого фильма нет.",
  "movie.toFeed": "К подборке",
  "movie.tabTitle": "Фильм",
  "movie.ageRating": "Возрастной рейтинг {value}",
  "movie.ratings": "Рейтинги",
  "movie.votes": "{n} голосов",
  "movie.ratingLink": "Открыть {source}",
  "movie.facts": "О фильме",
  "movie.director": "Режиссёр",
  "movie.writer": "Сценарист",
  "movie.producer": "Продюсер",
  "movie.composer": "Композитор",
  "movie.creators": "Создатели",
  "movie.studio": "Студия",
  "movie.country": "Страна",
  "movie.year": "Год",
  "movie.budget": "Бюджет",
  "movie.revenue": "Кассовые сборы",
  "movie.format": "Формат",
  "movie.formatMovie": "Фильм",
  "movie.formatTv": "Сериал",
  "movie.genres": "Жанры",
  "movie.duration": "Продолжительность",
  "movie.seasons": "Сезоны",
  "movie.hours": "{n} ч",
  "movie.minutes": "{n} мин",
  "movie.overview": "Описание",
  "movie.cast": "В ролях",
  "movie.photoAlt": "Фото: {name}",
  "movie.tags": "Жанры и теги",
  "movie.scrollLeft": "Прокрутить влево",
  "movie.scrollRight": "Прокрутить вправо",
  "movie.reactions": "Ваша реакция",
  "movie.saveError": "Не удалось сохранить реакцию. Попробуйте ещё раз.",
  "movie.why": "Почему вам",
  "movie.more": "Ещё",
  "movie.less": "Свернуть",
} as const;

export type MessageKey = keyof typeof ru;

const en: Record<MessageKey, string> = {
  "meta.title": "CineMate — what to watch today",
  "meta.description":
    "Movie recommendations for your taste: a couple of minutes of onboarding, then a list with explanations.",

  "nav.label": "Main navigation",
  "nav.recommendations": "For you",
  "nav.search": "Search",
  "nav.profile": "Profile",
  "nav.language": "Interface language",

  "footer.data": "Movie data and ratings —",
  "footer.tmdbIntro": "TMDB notice:",
  "footer.imdb":
    "IMDb ratings: information courtesy of IMDb, for personal and non-commercial use:",

  "home.title": "What to watch today?",
  "home.lead":
    "Rate a few movies — we'll find people with a similar taste and show what they liked",
  "home.start": "Find a movie",
  "home.toFeed": "To your picks",
  "home.note": "No sign-up · 2 minutes",
  "home.how": "How it works",
  "home.step1.title": "Rate 10 movies",
  "home.step1.text": "Like or dislike with one tap, it takes a couple of minutes.",
  "home.step2.title": "We find people with a similar taste",
  "home.step2.text": "We compare your ratings with those of other viewers.",
  "home.step3.title": "Get picks with an explanation",
  "home.step3.text": "Every movie comes with the reason it is on your list.",
  "home.exampleTitle": "What a hint looks like",
  "home.exampleMovie": "A movie from your picks",
  "home.exampleNote": "An example: every movie in your picks has its own explanation.",
  "home.trust": "{ratings} ratings · {movies} movies",
  "home.wallLabel": "Posters of popular movies",

  "ui.close": "Close",
  "ui.clear": "Clear",
  "ui.search": "Search",
  "ui.searchPlaceholder": "Movie or series",
  "ui.undo": "Undo",
  "ui.moreLines": "Show all",
  "ui.actions": "Reactions",
  "ui.seriesBadge": "Series",
  "ui.errorTitle": "Something went wrong",
  "ui.explainAlso": "they also rated {titles} highly",
  "reaction.seenShort": "Watched",
  "reaction.hide": "Hide",
  "common.loading": "Loading…",
  "common.retry": "Retry",
  "poster.alt": "Poster of “{title}”",
  "poster.missing": "No poster",
  "poster.none": "No poster",

  "reaction.like": "Like",
  "reaction.dislike": "Dislike",
  "reaction.notSeen": "Haven't seen",
  "reaction.watched": "Already seen",
  "reaction.notInterested": "Not interested",

  "onboarding.progress": "{current} / {total}",
  "onboarding.skip": "Skip",
  "onboarding.loadError":
    "Could not load the cards. Check your connection and try again.",
  "onboarding.done": "Done! Building your picks…",
  "onboarding.toRecommendations": "Go to recommendations",
  "onboarding.saveError": "Could not save your answer. Check your connection and press Retry.",
  "onboarding.enough": "Enough, show my picks",
  "onboarding.undo": "Undo",
  "onboarding.hint": "Swipe right to like, left to pass",
  "onboarding.likeLabel": "LIKE",
  "onboarding.nopeLabel": "NOPE",
  "onboarding.deck": "Card deck",

  "recommendations.title": "For you",
  "recommendations.fallback":
    "For now these are just popular movies — rate a few more and the list will get more accurate.",
  "recommendations.rateMore": "Rate movies",
  "recommendations.reactError":
    "Could not save your reaction. Please try again.",
  "recommendations.loadError":
    "Could not load recommendations. Check your connection and try again.",
  "recommendations.empty": "No more movies — check back later.",
  "recommendations.end":
    "That's all the recommendations for now. Rate more movies — the picks will update.",
  "recommendations.refresh": "Refresh picks",
  "recommendations.moreError": "Could not load more movies.",
  "recommendations.buttonLabel": "{action}: {title}",
  "recommendations.showMore": "Show more",
  "recommendations.showLess": "Show less",

  "feed.basedOn": "Picked from {n} {ratings}",
  "feed.toastLike": "Liked: “{title}”",
  "feed.toastDislike": "Disliked: “{title}”",
  "feed.toastWatched": "Watched: “{title}”",
  "feed.toastHide": "Hidden “{title}”",
  "feed.undoLate": "The reaction is already saved",
  "feed.endTitle": "That’s all for now",
  "feed.endText": "These are all the picks for now. Refresh the list or rate more movies.",

  "explain.liked": "Liked by {n} {people} with similar taste",
  "explain.also": "; they also rated {titles} highly",
  "explain.and": "and",
  "explain.taste": "You often like {name}",
  "explain.twin": "Liked by a viewer who shares {common} of your {of} likes",
  "explain.nextPart.one": "Next part: you rated part {parts}",
  "explain.nextPart.many": "Next part: you rated parts {parts}",
  "collection.line": "{name} Collection · {n} {films}",

  "profile.title": "Your profile",
  "profile.statRated": "Ratings",
  "profile.statLiked": "Liked",
  "profile.statGenre": "Favourite genre",
  "profile.lists": "Rating lists",
  "profile.segAll": "All",
  "profile.emptySegment": "Nothing in this list yet.",
  "profile.open": "Open the movie page",
  "profile.itemLabel": "{title}: {value}. Change the rating",
  "profile.language": "Language",
  "profile.restartTitle": "Start over?",
  "profile.saveError": "Could not change the rating. Please try again.",
  "profile.loadError":
    "Could not load your ratings. Check your connection and try again.",
  "profile.empty": "You haven't rated anything yet.",
  "profile.rate": "Rate movies",
  "profile.changeTo": "Change the rating of “{title}” to “{value}”",
  "profile.restart": "Start over",
  "profile.restartConfirm": "Your ratings on this device will be lost.",
  "profile.restartCancel": "Cancel",
  "profile.restartError": "Could not start over. Please try again.",

  "categories.count": "you disliked {n} of {total}",
  "categories.show": "Show",
  "categories.hide": "Hide",
  "categories.showLabel": "Show the category “{name}” in the feed",
  "categories.hideLabel": "Move the category “{name}” down in the feed again",
  "categories.title": "Hidden categories",
  "categories.hint":
    "If you disliked a whole category, its movies are moved lower in the feed. You can bring them back.",
  "categories.empty": "Nothing is hidden yet.",
  "categories.shown": "shown",
  "categories.hidden": "moved down",
  "categories.saveError": "Could not save your choice. Please try again.",
  "categories.loadError": "Could not load hidden categories.",
  "categories.movies": "Rated movies in the category",
  "categories.moviesLoading": "Loading movies…",
  "categories.moviesEmpty": "No rated movies in this category yet.",
  "categories.moviesError": "Could not load the movies of this category.",
  "categories.ratingError": "Could not save the rating. Please try again.",
  "categories.lifted": "rule lifted: you liked one",

  "search.title": "Search",
  "search.emptyTitle": "Nothing found",
  "search.emptyText": "Check the spelling or search by the original title.",
  "search.recent": "Recent searches",
  "search.removeRecent": "Remove the query “{query}”",
  "search.results": "Search results",
  "search.label": "Movie or TV show title",
  "search.hint": "Type at least two characters to find a movie or TV show.",
  "search.searching": "Searching…",
  "search.unavailable": "Search is unavailable: the server has no TMDB key.",
  "search.error": "Search failed. Please try again a bit later.",
  "search.empty": "Nothing found.",
  "search.saveError": "Could not save. Please try again.",
  "search.tv": "TV show",
  "search.watched": "Seen",

  "movie.back": "Back",
  "movie.loadError":
    "Could not load the movie. Check your connection and try again.",
  "movie.notFound": "This movie does not exist.",
  "movie.toFeed": "To recommendations",
  "movie.tabTitle": "Movie",
  "movie.ageRating": "Age rating {value}",
  "movie.ratings": "Ratings",
  "movie.votes": "{n} votes",
  "movie.ratingLink": "Open {source}",
  "movie.facts": "About",
  "movie.director": "Director",
  "movie.writer": "Writer",
  "movie.producer": "Producer",
  "movie.composer": "Composer",
  "movie.creators": "Created by",
  "movie.studio": "Studio",
  "movie.country": "Country",
  "movie.year": "Year",
  "movie.budget": "Budget",
  "movie.revenue": "Box office",
  "movie.format": "Format",
  "movie.formatMovie": "Movie",
  "movie.formatTv": "TV show",
  "movie.genres": "Genres",
  "movie.duration": "Runtime",
  "movie.seasons": "Seasons",
  "movie.hours": "{n} h",
  "movie.minutes": "{n} min",
  "movie.overview": "Overview",
  "movie.cast": "Cast",
  "movie.photoAlt": "Photo: {name}",
  "movie.tags": "Genres and tags",
  "movie.scrollLeft": "Scroll left",
  "movie.scrollRight": "Scroll right",
  "movie.reactions": "Your reaction",
  "movie.saveError": "Could not save your reaction. Please try again.",
  "movie.why": "Why you",
  "movie.more": "More",
  "movie.less": "Less",
};

export const MESSAGES: Record<Lang, Record<MessageKey, string>> = { ru, en };

export type PluralForms = Partial<Record<Intl.LDMLPluralRule, string>> & {
  other: string;
};

/** Noun forms by plural category; Russian needs one/few/many, English one/other. */
export const PLURALS = {
  movie: {
    ru: { one: "фильм", few: "фильма", many: "фильмов", other: "фильма" },
    en: { one: "movie", other: "movies" },
  },
  film: {
    ru: { one: "фильм", few: "фильма", many: "фильмов", other: "фильма" },
    en: { one: "film", other: "films" },
  },
  people: {
    ru: { one: "человеку", other: "людям" },
    en: { one: "person", other: "people" },
  },
  rating: {
    ru: { one: "оценке", other: "оценкам" },
    en: { one: "rating", other: "ratings" },
  },
  season: {
    ru: { one: "сезон", few: "сезона", many: "сезонов", other: "сезона" },
    en: { one: "season", other: "seasons" },
  },
  episode: {
    ru: { one: "серия", few: "серии", many: "серий", other: "серии" },
    en: { one: "episode", other: "episodes" },
  },
} satisfies Record<string, Record<Lang, PluralForms>>;

export type PluralKey = keyof typeof PLURALS;

/** The form of noun ``key`` that agrees with the integer ``n`` ("1 фильм", "2 фильма", "5 фильмов"). */
export function plural(lang: Lang, key: PluralKey, n: number): string {
  const forms: PluralForms = PLURALS[key][lang];
  return forms[new Intl.PluralRules(lang).select(n)] ?? forms.other;
}

export type Vars = Record<string, string | number>;
export type Translate = (key: MessageKey, vars?: Vars) => string;

export function format(template: string, vars: Vars = {}): string {
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    name in vars ? String(vars[name]) : match,
  );
}

export function translate(lang: Lang): Translate {
  return (key, vars) => format(MESSAGES[lang][key], vars);
}
