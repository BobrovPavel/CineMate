import { describe, expect, it, vi } from "vitest";

import { DeckSession } from "./deckSession";

function setup(ids = [1, 2, 3, 4, 5, 6, 7]) {
  const sent: { movieId: number; kind: string; keepalive: boolean }[] = [];
  const send = vi.fn(async (a, o) => {
    sent.push({ ...a, keepalive: o.keepalive });
  });
  const session = new DeckSession(ids, send, () => {}, 60_000);
  return { session, sent, send };
}

describe("DeckSession", () => {
  it("переходит к следующей карточке сразу, запрос не уходит", () => {
    const { session, sent } = setup();
    expect(session.answer("like")).toBe(1);
    expect(session.deck.index).toBe(1);
    expect(sent).toEqual([]);
    expect(session.canUndo).toBe(true);
  });

  it("следующий ответ отправляет предыдущий и сбрасывает canUndo до нового", () => {
    const { session, sent } = setup();
    session.answer("like");
    session.answer("dislike");
    expect(sent).toEqual([{ movieId: 1, kind: "like", keepalive: false }]);
    expect(session.canUndo).toBe(true);
  });

  it("«Вернуть» не отправляет ничего и возвращает карточку", () => {
    const { session, sent } = setup();
    session.answer("like");
    expect(session.undo()).toBe(true);
    expect(session.deck.index).toBe(0);
    expect(session.canUndo).toBe(false);
    session.flushForExit();
    expect(sent).toEqual([]);
  });

  it("нельзя вернуть уже отправленный ответ", () => {
    const { session } = setup();
    session.answer("like");
    session.flushForExit();
    expect(session.undo()).toBe(false);
    expect(session.deck.index).toBe(1);
  });

  it("при уходе ответ уходит с keepalive", () => {
    const { session, sent } = setup();
    session.answer("not_seen");
    session.flushForExit();
    expect(sent).toEqual([{ movieId: 1, kind: "not_seen", keepalive: true }]);
  });

  it("finish отправляет ответ, ждёт его и закрывает ввод", async () => {
    const { session, sent } = setup([1, 2]);
    session.answer("like");
    session.answer("like");
    expect(session.finished).toBe(true);
    await session.finish(1000);
    expect(sent.map((s) => s.movieId)).toEqual([1, 2]);
    expect(session.answer("like")).toBeNull();
    expect(session.undo()).toBe(false);
  });

  it("не отвечает дважды на одну карточку и не выходит за колоду", () => {
    const { session } = setup([1]);
    expect(session.answer("like")).toBe(1);
    expect(session.answer("like")).toBeNull();
    expect(session.deck.answers).toHaveLength(1);
  });

  it("ошибка отправки не ломает колоду", async () => {
    const send = vi.fn(async () => {
      throw new Error("offline");
    });
    const session = new DeckSession([1, 2], send, () => {}, 60_000);
    session.answer("like");
    await expect(session.finish(1000)).resolves.toBeUndefined();
  });
});
