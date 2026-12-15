import { describe, expect, it } from "vitest";

import type { ImportJob } from "./api";
import {
  acceptFor,
  checkFile,
  fileMatchesSource,
  ImportFailed,
  isFinished,
  MAX_UPLOAD_BYTES,
  pollImport,
  profileIsSaved,
  progressPercent,
  reasonKey,
  summarize,
  unmatchedLabel,
  unmatchedPreview,
  uploadErrorKey,
} from "./importFlow";
import { MESSAGES } from "./i18n";

const job = (over: Partial<ImportJob> = {}): ImportJob => ({
  id: 1,
  source: "imdb",
  status: "running",
  total: 450,
  processed: 0,
  found: 0,
  not_found: 0,
  imported: 0,
  already_rated: 0,
  unmatched: [],
  error: null,
  ...over,
});

describe("checkFile", () => {
  it("пропускает ratings.csv для IMDb и ZIP для Letterboxd", () => {
    expect(checkFile({ name: "ratings.csv", size: 100 }, "imdb")).toBeNull();
    expect(checkFile({ name: "letterboxd-export.zip", size: 100 }, "letterboxd")).toBeNull();
    expect(checkFile({ name: "ratings.CSV", size: 100 }, "letterboxd")).toBeNull();
  });

  it("ZIP не подходит для IMDb", () => {
    expect(checkFile({ name: "export.zip", size: 100 }, "imdb")).toBe("import.error.wrongFile");
  });

  it("чужой тип файла, пустой и слишком большой", () => {
    expect(checkFile({ name: "photo.png", size: 100 }, "imdb")).toBe("import.error.wrongFile");
    expect(checkFile({ name: "ratings.csv", size: 0 }, "imdb")).toBe("import.error.empty");
    expect(checkFile({ name: "ratings.csv", size: MAX_UPLOAD_BYTES + 1 }, "imdb")).toBe(
      "import.error.tooLarge",
    );
    expect(checkFile({ name: "ratings.csv", size: MAX_UPLOAD_BYTES }, "imdb")).toBeNull();
  });
});

describe("fileMatchesSource / acceptFor", () => {
  it("без выбранного сервиса годятся оба формата", () => {
    expect(fileMatchesSource("a.zip", null)).toBe(true);
    expect(fileMatchesSource("a.csv", null)).toBe(true);
    expect(fileMatchesSource("a.txt", null)).toBe(false);
  });

  it("accept отличается по сервису", () => {
    expect(acceptFor("imdb")).not.toContain("zip");
    expect(acceptFor("letterboxd")).toContain(".zip");
  });
});

describe("uploadErrorKey", () => {
  it("статусы сервера превращаются в понятный текст", () => {
    expect(uploadErrorKey(413)).toBe("import.error.tooLarge");
    expect(uploadErrorKey(422)).toBe("import.error.wrongFile");
    expect(uploadErrorKey(429)).toBe("import.error.limit");
    expect(uploadErrorKey(401)).toBe("import.error.session");
    expect(uploadErrorKey(500)).toBe("import.error.generic");
    expect(uploadErrorKey(null)).toBe("import.error.generic");
  });

  it("у каждого ключа есть текст на ru и en", () => {
    for (const status of [413, 422, 429, 401, 500, null]) {
      const key = uploadErrorKey(status);
      expect(MESSAGES.ru[key]).toBeTruthy();
      expect(MESSAGES.en[key]).toBeTruthy();
    }
  });
});

describe("progress", () => {
  it("проценты и границы", () => {
    expect(progressPercent(job({ processed: 0 }))).toBe(0);
    expect(progressPercent(job({ processed: 225 }))).toBe(50);
    expect(progressPercent(job({ processed: 900 }))).toBe(100);
    expect(progressPercent(job({ total: 0 }))).toBe(0);
    expect(progressPercent(job({ status: "done", processed: 1 }))).toBe(100);
  });

  it("завершённость", () => {
    expect(isFinished(job({ status: "pending" }))).toBe(false);
    expect(isFinished(job({ status: "running" }))).toBe(false);
    expect(isFinished(job({ status: "done" }))).toBe(true);
    expect(isFinished(job({ status: "failed" }))).toBe(true);
  });
});

describe("summarize и ненайденные", () => {
  it("«Нашли 412 из 450»", () => {
    const s = summarize(job({ found: 412, not_found: 38, imported: 400, already_rated: 12 }));
    expect(s).toEqual({ found: 412, total: 450, imported: 400, alreadyRated: 12, unmatched: 38 });
  });

  it("подпись с годом и без", () => {
    expect(unmatchedLabel({ title: "Дюна", year: 2021 })).toBe("Дюна (2021)");
    expect(unmatchedLabel({ title: "Дюна", year: null })).toBe("Дюна");
    expect(unmatchedLabel({ title: null, year: null })).toBe("—");
  });

  it("у каждой причины есть текст", () => {
    for (const r of ["not_found", "ambiguous", "no_year", "tmdb_error"] as const) {
      expect(MESSAGES.en[reasonKey(r)]).toBeTruthy();
    }
  });

  it("список ненайденных обрезается", () => {
    expect(unmatchedPreview([1, 2, 3], 2)).toEqual([1, 2]);
    expect(unmatchedPreview([1], 5)).toEqual([1]);
  });
});

describe("pollImport", () => {
  const noSleep = () => Promise.resolve();

  it("опрашивает до завершения и сообщает о каждом ответе", async () => {
    const answers = [
      job({ status: "pending" }),
      job({ status: "running", processed: 10 }),
      job({ status: "done", processed: 450, found: 412 }),
    ];
    const seen: string[] = [];
    const result = await pollImport(
      1,
      () => Promise.resolve(answers.shift()!),
      (j) => seen.push(j.status),
      { sleep: noSleep },
    );
    expect(result.found).toBe(412);
    expect(seen).toEqual(["pending", "running", "done"]);
  });

  it("failed тоже завершает ожидание", async () => {
    const result = await pollImport(1, () => Promise.resolve(job({ status: "failed" })), () => {}, {
      sleep: noSleep,
    });
    expect(result.status).toBe("failed");
  });

  it("одна сетевая ошибка не страшна, три подряд — конец", async () => {
    let n = 0;
    const flaky = () => {
      n += 1;
      return n === 1 ? Promise.reject(new Error("net")) : Promise.resolve(job({ status: "done" }));
    };
    expect((await pollImport(1, flaky, () => {}, { sleep: noSleep })).status).toBe("done");

    await expect(
      pollImport(1, () => Promise.reject(new Error("net")), () => {}, { sleep: noSleep }),
    ).rejects.toThrow("net");
  });

  it("прерывается сигналом", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(
      pollImport(1, () => Promise.resolve(job()), () => {}, {
        sleep: noSleep,
        signal: controller.signal,
      }),
    ).rejects.toThrow();
  });

  it("бесконечное «running» заканчивается ошибкой времени", async () => {
    await expect(
      pollImport(1, () => Promise.resolve(job()), () => {}, { sleep: noSleep }),
    ).rejects.toBeInstanceOf(ImportFailed);
  });
});

describe("profileIsSaved", () => {
  it("предложение только тому, у кого профиль не сохранён", () => {
    expect(profileIsSaved({ saved: false })).toBe(false);
    expect(profileIsSaved({ saved: true })).toBe(true);
    expect(profileIsSaved({})).toBe(true);
    expect(profileIsSaved(null)).toBe(true);
  });
});
