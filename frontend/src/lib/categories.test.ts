import { describe, expect, it } from "vitest";

import { MESSAGES, translate } from "./i18n";
import type { CategoryMovie, CategoryPref } from "./api";
import {
  categoryCount,
  categoryId,
  categoryState,
  dislikedMovies,
  leaveCategory,
  orderCategories,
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
  show: false,
  state: "hidden",
};
const animation: CategoryPref = {
  kind: "genre",
  key: "16",
  name: "Анимация",
  disliked: 6,
  rated: 6,
  show: false,
  state: "hidden",
};
const shown: CategoryPref = {
  ...animation,
  key: "35",
  show: true,
  state: "shown",
};

describe("categories helpers", () => {
  it("categoryCount", () => {
    expect(categoryCount("ru", marvel)).toBe("вы дизлайкнули 5 из 5");
  });

  it("categoryId различает вид и ключ", () => {
    expect(categoryId(marvel)).toBe("studio:420");
    expect(categoryId(animation)).not.toBe(categoryId(shown));
  });
});

describe("orderCategories", () => {
  const manual: CategoryPref = { ...marvel, key: "1", state: "hidden_manual" };
  const kept: CategoryPref = {
    ...marvel,
    key: "2",
    disliked: 7,
    rated: 10,
    state: "kept",
  };

  it("правило → вручную → возвращённые → не опущенные, порядок внутри сохраняется", () => {
    const list = [kept, shown, manual, marvel, animation];
    expect(orderCategories(list).map((c) => c.state)).toEqual([
      "hidden",
      "hidden",
      "hidden_manual",
      "shown",
      "kept",
    ]);
    expect(orderCategories(list).slice(0, 2)).toEqual([marvel, animation]);
    expect(list[0]).toBe(kept); // does not mutate
  });

  it("строка kept: «вы дизлайкнули 7 из 10»", () => {
    expect(categoryCount("ru", kept)).toBe("вы дизлайкнули 7 из 10");
    expect(categoryState(kept)).toBe("kept");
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
    expect(categoryState({ ...eleven, show: true, state: "shown" })).toBe(
      "shown",
    );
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
    expect(translate("ru")(a.button)).toBe("Вернуть в ленту");
    expect(translate("en")(a.button)).toBe("Bring back to feed");
    expect(translate("ru")(a.label, { name: "Комедия" })).toBe(
      "Вернуть категорию «Комедия» в ленту",
    );
  });

  it("shown: пояснение и «Снова опускать ниже»", () => {
    const a = stateAction("shown");
    expect(translate("ru")(a.explain)).toBe(
      "Категория в ленте наравне с остальными.",
    );
    expect(translate("ru")(a.button)).toBe("Снова опускать ниже");
    expect(translate("en")(a.explain)).toBe(
      "This category is in your feed like any other.",
    );
    expect(translate("en")(a.button)).toBe("Move down again");
  });

  it("kept: пояснение с долей из настройки и «Опускать ниже»", () => {
    const a = stateAction("kept");
    expect(a.mode).toBe("hide");
    expect(translate("ru")(a.explain, { percent: 80 })).toBe(
      "Не опущена: дизлайков меньше 80 % оценок в категории.",
    );
    expect(translate("en")(a.explain, { percent: 90 })).toBe(
      "Not moved down: dislikes are under 90% of your ratings here.",
    );
    expect(translate("ru")(a.button)).toBe("Опускать ниже");
    expect(translate("en")(a.button)).toBe("Move down");
    expect(translate("ru")(a.label, { name: "Комедия" })).toBe(
      "Опускать категорию «Комедия» ниже в ленте",
    );
  });

  it("hidden_manual: пояснение и «Не опускать», снимающая настройку", () => {
    const a = stateAction("hidden_manual");
    expect(a.mode).toBe("auto");
    expect(translate("ru")(a.button)).toBe("Не опускать");
    expect(translate("en")(a.button)).toBe("Stop moving down");
    expect(translate("ru")(a.explain)).toContain("вручную");
  });

  it("режимы остальных состояний: hidden возвращает в ленту, shown отдаёт правилу", () => {
    expect(stateAction("hidden").mode).toBe("show");
    expect(stateAction("shown").mode).toBe("auto");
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
    show: false,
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
