import { describe, expect, it } from "vitest";

import {
  INITIAL_DECK,
  MIN_ANSWERS,
  answerCard,
  answerForKey,
  canShowEnough,
  decideSwipe,
  isFinished,
  labelOpacity,
  tiltDegrees,
  undoAnswer,
} from "./deck";

describe("жесты", () => {
  it("наклон до ±12° и пропорционален сдвигу", () => {
    expect(tiltDegrees(0)).toBe(0);
    expect(tiltDegrees(50)).toBe(6);
    expect(tiltDegrees(500)).toBe(12);
    expect(tiltDegrees(-500)).toBe(-12);
  });

  it("метки появляются с 30 % пути, каждая со своей стороны", () => {
    expect(labelOpacity(30, "like")).toBe(0);
    expect(labelOpacity(65, "like")).toBeCloseTo(0.5);
    expect(labelOpacity(100, "like")).toBe(1);
    expect(labelOpacity(65, "dislike")).toBe(0);
    expect(labelOpacity(-100, "dislike")).toBe(1);
  });

  it("порог 100 px", () => {
    expect(decideSwipe(99, 0, 2000)).toBeNull();
    expect(decideSwipe(100, 0, 2000)).toBe("like");
    expect(decideSwipe(-120, 0, 2000)).toBe("dislike");
  });

  it("быстрый свайп срабатывает раньше порога", () => {
    expect(decideSwipe(60, 0, 80)).toBe("like");
    expect(decideSwipe(-60, 0, 80)).toBe("dislike");
    expect(decideSwipe(20, 0, 10)).toBeNull();
  });

  it("вертикальный жест — не свайп", () => {
    expect(decideSwipe(120, 200, 100)).toBeNull();
  });
});

describe("колода", () => {
  it("ответ сразу двигает колоду и пополняет историю", () => {
    const state = answerCard(INITIAL_DECK, 7, "like");
    expect(state.index).toBe(1);
    expect(state.answers).toEqual([{ movieId: 7, kind: "like" }]);
  });

  it("«Вернуть» снимает последний ответ", () => {
    let state = answerCard(INITIAL_DECK, 1, "like");
    state = answerCard(state, 2, "not_seen");
    const result = undoAnswer(state);
    expect(result?.undone).toEqual({ movieId: 2, kind: "not_seen" });
    expect(result?.state.index).toBe(1);
    expect(result?.state.answers).toHaveLength(1);
  });

  it("нечего возвращать на пустой колоде", () => {
    expect(undoAnswer(INITIAL_DECK)).toBeNull();
  });

  it("«Хватит…» после пяти ответов, возврат уменьшает счётчик", () => {
    let state = INITIAL_DECK;
    for (let i = 0; i < MIN_ANSWERS; i++) {
      expect(canShowEnough(state)).toBe(false);
      state = answerCard(state, i, "like");
    }
    expect(canShowEnough(state)).toBe(true);
    expect(canShowEnough(undoAnswer(state)!.state)).toBe(false);
  });

  it("колода закончилась, когда ушла последняя карточка", () => {
    expect(isFinished(INITIAL_DECK, 0)).toBe(false);
    expect(isFinished(answerCard(INITIAL_DECK, 1, "like"), 1)).toBe(true);
    expect(isFinished(INITIAL_DECK, 2)).toBe(false);
  });

  it("клавиши", () => {
    expect(answerForKey("ArrowRight")).toBe("like");
    expect(answerForKey("ArrowLeft")).toBe("dislike");
    expect(answerForKey("ArrowDown")).toBe("not_seen");
    expect(answerForKey("Enter")).toBeNull();
  });
});
