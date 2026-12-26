import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DeferredActions, type DeferredSpec } from "./deferredAction";

describe("DeferredActions", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  function setup() {
    const onFailure = vi.fn();
    const actions = new DeferredActions(onFailure);
    const make = (send = vi.fn().mockResolvedValue(undefined)) => {
      const spec = { apply: vi.fn(), rollback: vi.fn(), send } satisfies DeferredSpec;
      return spec;
    };
    return { actions, onFailure, make };
  }

  it("показывает результат сразу, а запрос отправляет, когда тост закрылся", () => {
    const { actions, make } = setup();
    const spec = make();
    actions.run(spec);
    expect(spec.apply).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(4999);
    expect(spec.send).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(spec.send).toHaveBeenCalledExactlyOnceWith({ keepalive: false });
  });

  it("supersede убирает ожидающее действие без запроса и без отката", () => {
    const { actions, make } = setup();
    const first = make();
    const second = make();
    actions.run(first);
    expect(actions.supersede(second)).toBe(false);
    expect(actions.hasPending).toBe(true);
    expect(actions.supersede(first)).toBe(true);
    actions.run(second);
    vi.advanceTimersByTime(5000);
    expect(first.send).not.toHaveBeenCalled();
    expect(first.rollback).not.toHaveBeenCalled();
    expect(second.send).toHaveBeenCalledOnce();
  });

  it("отменённое действие не отправляется и откатывает интерфейс", () => {
    const { actions, make } = setup();
    const spec = make();
    actions.run(spec);
    expect(actions.undo(spec)).toBe(true);
    expect(spec.rollback).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(10000);
    void actions.flush();
    expect(spec.send).not.toHaveBeenCalled();
  });

  it("«Отменить» после отправки — поздно, откатывать нечего", () => {
    const { actions, make } = setup();
    const spec = make();
    actions.run(spec);
    vi.advanceTimersByTime(5000);
    expect(actions.undo(spec)).toBe(false);
    expect(spec.rollback).not.toHaveBeenCalled();
  });

  it("следующее действие отправляет предыдущее", () => {
    const { actions, make } = setup();
    const first = make();
    const second = make();
    actions.run(first);
    actions.run(second);
    expect(first.send).toHaveBeenCalledOnce();
    expect(second.send).not.toHaveBeenCalled();
    // the toast of the first action is gone: its "Undo" cannot drop the second one
    expect(actions.undo(first)).toBe(false);
    expect(actions.hasPending).toBe(true);
  });

  it("уход со страницы отправляет отложенное с keepalive", () => {
    const { actions, make } = setup();
    const target = new EventTarget();
    actions.attachPageHide(target as unknown as Window);
    const spec = make();
    actions.run(spec);
    target.dispatchEvent(new Event("pagehide"));
    expect(spec.send).toHaveBeenCalledExactlyOnceWith({ keepalive: true });
    vi.advanceTimersByTime(10000);
    expect(spec.send).toHaveBeenCalledOnce();
  });

  it("ошибка запроса откатывает интерфейс и даёт «Повторить»", async () => {
    const { actions, onFailure, make } = setup();
    const send = vi.fn().mockRejectedValueOnce(new Error("net")).mockResolvedValue(undefined);
    const spec = make(send);
    actions.run(spec);
    await actions.flush();
    expect(spec.rollback).toHaveBeenCalledOnce();
    expect(onFailure).toHaveBeenCalledOnce();

    onFailure.mock.calls[0][0].retry();
    expect(spec.apply).toHaveBeenCalledTimes(2);
    expect(send).toHaveBeenCalledTimes(2);
    await actions.flush();
    expect(spec.rollback).toHaveBeenCalledOnce();
  });

  it("ответ false считается ошибкой; после keepalive об ошибке молчим", async () => {
    const { actions, onFailure, make } = setup();
    const spec = make(vi.fn().mockResolvedValue(false));
    actions.run(spec);
    expect(await actions.flush()).toBe(false);
    expect(onFailure).toHaveBeenCalledOnce();

    const gone = make(vi.fn().mockRejectedValue(new Error("net")));
    actions.run(gone);
    await actions.flush({ keepalive: true });
    expect(onFailure).toHaveBeenCalledOnce();
    expect(gone.rollback).not.toHaveBeenCalled();
  });
});
