import { describe, expect, it } from "vitest";

import {
  authenticationToJson,
  base64UrlToBytes,
  bytesToBase64Url,
  creationOptions,
  passkeyFailure,
  registrationToJson,
  requestOptions,
  supportsPasskeys,
} from "./passkey";
import { isRedirectProvider, oauthProviders } from "./profile";

const buffer = (...bytes: number[]) => new Uint8Array(bytes).buffer;

describe("base64url", () => {
  it("кодирует без паддинга и с безопасным алфавитом", () => {
    expect(bytesToBase64Url(new Uint8Array([251, 255, 254]))).toBe("-__-");
    expect(bytesToBase64Url(new Uint8Array([1]))).toBe("AQ");
  });

  it("возвращает те же байты", () => {
    const bytes = Uint8Array.from({ length: 70 }, (_, i) => (i * 37) % 256);
    expect(Array.from(base64UrlToBytes(bytesToBase64Url(bytes)))).toEqual(Array.from(bytes));
  });
});

describe("supportsPasskeys", () => {
  it("нужен конструктор PublicKeyCredential", () => {
    expect(supportsPasskeys({ PublicKeyCredential: function () {} })).toBe(true);
    expect(supportsPasskeys({})).toBe(false);
    expect(supportsPasskeys(undefined)).toBe(false);
  });
});

describe("options", () => {
  it("регистрация: challenge, user.id и исключённые ключи становятся буферами", () => {
    const options = creationOptions({
      rp: { id: "x.com", name: "CineMate" },
      challenge: "AQID",
      user: { id: "BAU", name: "CineMate", displayName: "CineMate" },
      excludeCredentials: [{ id: "Bg", type: "public-key" }],
    });
    expect(Array.from(options.challenge as Uint8Array)).toEqual([1, 2, 3]);
    expect(Array.from(options.user.id as Uint8Array)).toEqual([4, 5]);
    expect(Array.from(options.excludeCredentials![0].id as Uint8Array)).toEqual([6]);
    expect(options.rp.id).toBe("x.com");
  });

  it("вход: без списка ключей остаётся без списка", () => {
    const options = requestOptions({ rpId: "x.com", challenge: "AQID" });
    expect(Array.from(options.challenge as Uint8Array)).toEqual([1, 2, 3]);
    expect(options.allowCredentials).toBeUndefined();
    expect(options.rpId).toBe("x.com");
  });
});

describe("credentials to JSON", () => {
  it("регистрация", () => {
    const json = registrationToJson({
      id: "abc",
      rawId: buffer(1, 2),
      type: "public-key",
      response: { clientDataJSON: buffer(3), attestationObject: buffer(4) },
    });
    expect(json).toEqual({
      id: "abc",
      rawId: "AQI",
      type: "public-key",
      response: { clientDataJSON: "Aw", attestationObject: "BA" },
    });
  });

  it("вход: userHandle только если он есть", () => {
    const base = {
      id: "abc",
      rawId: buffer(1),
      type: "public-key",
      response: {
        clientDataJSON: buffer(2),
        authenticatorData: buffer(3),
        signature: buffer(4),
        userHandle: null,
      },
    };
    expect(authenticationToJson(base).response).toEqual({
      clientDataJSON: "Ag",
      authenticatorData: "Aw",
      signature: "BA",
    });
    const withHandle = { ...base, response: { ...base.response, userHandle: buffer(5) } };
    expect((authenticationToJson(withHandle).response as Record<string, string>).userHandle).toBe(
      "BQ",
    );
  });
});

describe("passkeyFailure", () => {
  it("отказ человека не считается ошибкой", () => {
    expect(passkeyFailure(new DOMException("x", "NotAllowedError"))).toBe("cancelled");
  });

  it("сервер отказал", () => {
    expect(passkeyFailure(new Error("x"), 401)).toBe("rejected");
    expect(passkeyFailure(new Error("x"), 400)).toBe("rejected");
  });

  it("остальное — ошибка", () => {
    expect(passkeyFailure(new Error("x"), 500)).toBe("error");
    expect(passkeyFailure(new Error("x"), null)).toBe("error");
  });
});

describe("passkey в списке способов входа", () => {
  it("известный способ, но не ссылка-переход", () => {
    expect(oauthProviders(["google", "passkey"])).toEqual(["google", "passkey"]);
    expect(isRedirectProvider("passkey")).toBe(false);
  });
});
