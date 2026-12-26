import { describe, expect, it } from "vitest";

import { MESSAGES, translate } from "./i18n";
import type { CategoryMovie, CategoryPref } from "./api";
import {
  categoryCount,
  categoryId,
  categoryState,
  dislikedMovies,
  dropInFeed,
  leaveCategory,
  mergeLoaded,
  orderCategories,
  restoreRow,
  returnToFeed,
  sendDislikeAction,
  shouldLoadMovies,
  stateAction,
  toggleLabelKey,
  toggleOpen,
  withCategoryMovieAt,
  withDislikeGone,
  withoutCategoryMovie,
} from "./categories";

const marvel: CategoryPref = {
  kind: "studio",
  key: "420",
  name: "Marvel Studios",
  disliked: 5,
  rated: 5,
  state: "hidden",
};
const animation: CategoryPref = {
  kind: "genre",
  key: "16",
  name: "Анимация",
  disliked: 6,
  rated: 6,
  state: "hidden",
};
const other: CategoryPref = { ...animation, key: "35" };

describe("categories helpers", () => {
  it("categoryCount", () => {
    expect(categoryCount("ru", marvel)).toBe("вы дизлайкнули 5 из 5");
  });

  it("categoryId различает вид и ключ", () => {
    expect(categoryId(marvel)).toBe("studio:420");
    expect(categoryId(animation)).not.toBe(categoryId(other));
  });
});

describe("orderCategories", () => {
  const manual: CategoryPref = { ...marvel, key: "1", state: "hidden_manual" };

  it("правило → вручную → строки, уже вернувшиеся в ленту; порядок внутри сохраняется", () => {
    const back = { ...animation, key: "9", inFeed: true };
    const list = [back, manual, marvel, animation];
    expect(orderCategories(list).map(categoryState)).toEqual([
      "hidden",
      "hidden",
      "hidden_manual",
      "in_feed",
    ]);
    expect(orderCategories(list).slice(0, 2)).toEqual([marvel, animation]);
    expect(list[0]).toBe(back); // does not mutate
  });
});

describe("возврат в ленту", () => {
  const manual: CategoryPref = { ...marvel, key: "1", state: "hidden_manual" };
  const list = [marvel, manual, animation];

  it("свёрнутая строка уходит из списка сразу", () => {
    expect(returnToFeed(list, manual, false)).toEqual([marvel, animation]);
    expect(list).toHaveLength(3); // does not mutate
  });

  it("строка с открытым списком остаётся и помечается «в ленте»", () => {
    const next = returnToFeed(list, manual, true);
    expect(next.map(categoryId)).toEqual(list.map(categoryId));
    expect(categoryState(next[1])).toBe("in_feed");
    expect(categoryState(next[0])).toBe("hidden");
  });

  it("«Отменить» возвращает строку на место, повторно не дублирует", () => {
    const gone = returnToFeed(list, manual, false);
    expect(restoreRow(gone, manual, 1)).toEqual(list);
    const marked = returnToFeed(list, manual, true);
    expect(restoreRow(marked, manual, 1)).toEqual(list);
    expect(restoreRow(list, manual, 1)).toBe(list);
  });

  it("свёрнули список — строка «в ленте» исчезает, обычные остаются", () => {
    const marked = returnToFeed(list, manual, true);
    expect(dropInFeed(marked, manual).map(categoryId)).toEqual([
      "studio:420",
      "genre:16",
    ]);
    expect(dropInFeed(marked, marvel)).toEqual(marked);
  });

  it("после перезагрузки открытая строка, которой нет в ответе API, остаётся", () => {
    const loaded = [marvel, animation];
    const current = [marvel, { ...manual }, animation];
    const merged = mergeLoaded(loaded, current, new Set(["studio:1"]));
    expect(merged.map(categoryState)).toEqual(["hidden", "hidden", "in_feed"]);
    expect(merged[2].key).toBe("1");
    // закрытая — нет
    expect(mergeLoaded(loaded, current, new Set())).toEqual(loaded);
  });

  it("состояния «не опущена» в ответе API нет: тексты и ключи убраны", () => {
    for (const lang of ["ru", "en"] as const) {
      for (const key of [
        "moveDown",
        "moveDownLabel",
        "explainKept",
        "hideNow",
        "hideNowLabel",
      ]) {
        expect(MESSAGES[lang]).not.toHaveProperty(`categories.${key}`);
      }
    }
  });
});

describe("раскрытие категории", () => {
  it("список грузится только при первом раскрытии", () => {
    expect(shouldLoadMovies(false, false, false)).toBe(false);
    expect(shouldLoadMovies(true, false, false)).toBe(true);
    expect(shouldLoadMovies(true, true, false)).toBe(false);
    expect(shouldLoadMovies(true, false, true)).toBe(false);
  });

  it("toggleOpen открывает и закрывает, не мутируя набор", () => {
    const open = new Set<string>();
    const opened = toggleOpen(open, "studio:420");
    expect([...opened]).toEqual(["studio:420"]);
    expect(open.size).toBe(0);
    expect(toggleOpen(opened, "studio:420").size).toBe(0);
  });
});

describe("смена оценки в категории", () => {
  it("лайк уменьшает число дизлайков, «N из N» становится «N-1 из N»", () => {
    const next = withDislikeGone([marvel, animation], marvel, "like");
    expect(next[0]).toMatchObject({ disliked: 4, rated: 5 });
    expect(next[1]).toEqual(animation);
  });

  it("возврат дизлайка восстанавливает числа", () => {
    const liked = withDislikeGone([marvel], marvel, "like");
    expect(withDislikeGone(liked, marvel, "like", true)).toEqual([marvel]);
  });

  it("состояние берётся из API, а не вычисляется по счётчикам", () => {
    // 11 из 12: не все оценки — дизлайки, но API говорит «опущена»
    const eleven = { ...marvel, disliked: 11, rated: 12 };
    expect(categoryState(eleven)).toBe("hidden");
    // счётчики меняются оптимистично, состояние остаётся тем, что отдал API
    const [after] = withDislikeGone([marvel], marvel, "like");
    expect(categoryState(after)).toBe("hidden");
  });
});

describe("toggleLabelKey", () => {
  it("«Показать» для свёрнутого списка, «Скрыть» для раскрытого", () => {
    expect(translate("ru")(toggleLabelKey(false))).toBe("Показать");
    expect(translate("ru")(toggleLabelKey(true))).toBe("Скрыть");
    expect(translate("en")(toggleLabelKey(false))).toBe("Show");
    expect(translate("en")(toggleLabelKey(true))).toBe("Hide");
  });
});

describe("stateAction", () => {
  it("hidden: пояснение и «Вернуть в ленту»", () => {
    const a = stateAction("hidden");
    expect(translate("ru")(a.explain)).toBe(
      "Фильмы этой категории опускаются ниже в ленте.",
    );
    expect(translate("ru")(a.button!)).toBe("Вернуть в ленту");
    expect(translate("en")(a.button!)).toBe("Bring back to feed");
    expect(translate("ru")(a.label!, { name: "Комедия" })).toBe(
      "Вернуть категорию «Комедия» в ленту",
    );
  });

  it("in_feed: пояснение «наравне с остальными» и без кнопки", () => {
    const a = stateAction("in_feed");
    expect(translate("ru")(a.explain)).toBe(
      "Категория в ленте наравне с остальными.",
    );
    expect(translate("en")(a.explain)).toBe(
      "This category is in your feed like any other.",
    );
    expect(a.button!).toBeNull();
    expect(a.label).toBeNull();
  });

  it("hidden_manual: пояснение и «Не опускать», возвращающая в ленту", () => {
    const a = stateAction("hidden_manual");
    expect(a.mode).toBe("show");
    expect(translate("ru")(a.button!)).toBe("Не опускать");
    expect(translate("en")(a.button!)).toBe("Stop moving down");
    expect(translate("ru")(a.explain)).toContain("вручную");
  });

  it("статус из строки убран: ключей статуса нет, а старые тоже", () => {
    for (const lang of ["ru", "en"] as const) {
      for (const key of ["shown", "hidden", "lifted"]) {
        expect(MESSAGES[lang]).not.toHaveProperty(`categories.${key}`);
      }
      expect(MESSAGES[lang]).not.toHaveProperty("categories.show");
      expect(MESSAGES[lang]).not.toHaveProperty("categories.hide");
      expect(Object.values(MESSAGES[lang]).join("\n")).not.toMatch(
        /Показывать|Скрывать/,
      );
    }
  });
});

describe("category movie actions", () => {
  const movie = (id: number, value: 1 | -1): CategoryMovie => ({
    movie_id: id,
    title: `M${id}`,
    title_ru: null,
    year: 2000,
    poster_path: null,
    value,
  });
  const list = [movie(1, -1), movie(2, 1), movie(3, -1)];

  it("в списке только дизлайкнутые", () => {
    expect(dislikedMovies(list).map((m) => m.movie_id)).toEqual([1, 3]);
  });

  it("фильм уходит из списка и возвращается на своё место при откате", () => {
    const after = withoutCategoryMovie(list, 1);
    expect(after.map((m) => m.movie_id)).toEqual([2, 3]);
    expect(withCategoryMovieAt(after, list[0], 0)).toEqual(list);
    expect(withCategoryMovieAt(list, list[0], 0)).toBe(list); // already there
  });

  it("лайк: счётчик дизлайков уменьшается, оценённых столько же", () => {
    const [c] = withDislikeGone([marvel], marvel, "like");
    expect([c.disliked, c.rated]).toEqual([4, 5]);
  });

  it.each(["hide", "watched"] as const)(
    "%s: оценка снята, обе части счётчика уменьшаются",
    (a) => {
      const [c] = withDislikeGone([marvel], marvel, a);
      expect([c.disliked, c.rated]).toEqual([4, 4]);
      expect(categoryCount("ru", c)).toBe("вы дизлайкнули 4 из 4");
    },
  );

  it.each(["like", "hide", "watched"] as const)(
    "откат %s возвращает счётчик",
    (a) => {
      const once = withDislikeGone([marvel], marvel, a);
      expect(withDislikeGone(once, marvel, a, true)).toEqual([marvel]);
    },
  );

  it("не трогает другие категории и не уходит ниже нуля", () => {
    const zero = { ...marvel, disliked: 0, rated: 0 };
    expect(withDislikeGone([zero, animation], zero, "hide")).toEqual([
      zero,
      animation,
    ]);
  });

  it("лайк — это оценка, «Скрыть» и «Смотрел» — снятие оценки с отметкой", async () => {
    const calls: unknown[][] = [];
    const api = {
      rate: async (...a: [number, 1]) => void calls.push(["rate", ...a]),
      clear: async (...a: [number, "watched" | "not_interested"]) =>
        void calls.push(["clear", ...a]),
    };
    await sendDislikeAction(7, "like", api);
    await sendDislikeAction(7, "hide", api);
    await sendDislikeAction(7, "watched", api);
    expect(calls).toEqual([
      ["rate", 7, 1, false],
      ["clear", 7, "not_interested", false],
      ["clear", 7, "watched", false],
    ]);
  });

  it("ошибка запроса доходит до вызывающего (он откатывает список и счётчик)", async () => {
    const api = {
      rate: async () => {},
      clear: async () => {
        throw new Error("boom");
      },
    };
    await expect(sendDislikeAction(7, "watched", api)).rejects.toThrow("boom");
    const gone = withDislikeGone([marvel], marvel, "watched");
    expect(withDislikeGone(gone, marvel, "watched", true)).toEqual([marvel]);
  });

  it("подписи действий на обоих языках", () => {
    expect(translate("ru")("categories.actionHide", { title: "Т" })).toBe(
      "Скрыть: Т",
    );
    expect(translate("en")("categories.actionWatched", { title: "T" })).toBe(
      "Watched: T",
    );
    expect(translate("ru")("categories.actionLike", { title: "Т" })).toBe(
      "Нравится: Т",
    );
  });
});

describe("leaveCategory (the undo of a category action)", () => {
  const cat = { kind: "genre", key: "horror" } as const;
  const pref = {
    ...cat,
    name: "Horror",
    disliked: 3,
    rated: 3,
  } as CategoryPref;
  const m = (id: number) => ({ movie_id: id, value: -1 }) as CategoryMovie;
  const lists = { "genre:horror": { movies: [m(1), m(2), m(3)] } };

  it("фильм уходит из списка, счётчик падает; «Отменить» возвращает всё на место", () => {
    const plan = leaveCategory(lists, [pref], cat, 2, "hide")!;
    expect(plan.nextMovies.map((x) => x.movie_id)).toEqual([1, 3]);
    expect(plan.nextPrefs[0]).toMatchObject({ disliked: 2, rated: 2 });
    expect(plan.backMovies(plan.nextMovies).map((x) => x.movie_id)).toEqual([
      1, 2, 3,
    ]);
    expect(plan.backPrefs(plan.nextPrefs)[0]).toMatchObject({
      disliked: 3,
      rated: 3,
    });
  });

  it("лайк оставляет фильм оценённым: rated не меняется", () => {
    const plan = leaveCategory(lists, [pref], cat, 2, "like")!;
    expect(plan.nextPrefs[0]).toMatchObject({ disliked: 2, rated: 3 });
  });

  it("нет списка или фильма — нет и действия", () => {
    expect(leaveCategory({}, [pref], cat, 2, "hide")).toBeNull();
    expect(leaveCategory(lists, [pref], cat, 9, "hide")).toBeNull();
  });
});
