import { afterEach, describe, expect, it, vi } from "vitest";

const { fetchPublicPerson } = vi.hoisted(() => ({ fetchPublicPerson: vi.fn() }));
vi.mock("../../../../lib/serverApi", () => ({ fetchPublicPerson }));
vi.mock("../../../../components/people/PersonView", () => ({ PersonView: () => null }));

import PersonPage, { generateMetadata } from "./page";

afterEach(() => fetchPublicPerson.mockReset());

const props = (id: string, lang = "en", search: Record<string, string> = {}) => ({
  params: Promise.resolve({ lang, id }),
  searchParams: Promise.resolve(search),
});
const person = {
  id: 7,
  public: true,
  lang: "en",
  name: "Tom Hanks",
  second_name: null,
  profile_path: null,
  actor: [],
  director: [],
};
const NOT_FOUND = { digest: "NEXT_HTTP_ERROR_FALLBACK;404" };

describe("person page", () => {
  it("an unknown person is a 404", async () => {
    fetchPublicPerson.mockResolvedValue({ status: "missing" });
    await expect(PersonPage(props("7-x"))).rejects.toMatchObject(NOT_FOUND);
  });

  it("an address that is not an id, or a bad ?page=, is a 404 without asking the API", async () => {
    await expect(PersonPage(props("abc"))).rejects.toMatchObject(NOT_FOUND);
    await expect(PersonPage(props("7-x", "en", { page: "0" }))).rejects.toMatchObject(NOT_FOUND);
    expect(fetchPublicPerson).not.toHaveBeenCalled();
  });

  it("a page past the last one is a 404", async () => {
    fetchPublicPerson.mockResolvedValue({ status: "ok", person });
    await expect(
      PersonPage(props("7-tom-hanks", "en", { page: "2" })),
    ).rejects.toMatchObject(NOT_FOUND);
  });

  it("a wrong name is a permanent redirect to the same language's address", async () => {
    fetchPublicPerson.mockResolvedValue({
      status: "ok",
      person: { ...person, lang: "ru", name: "Том Хэнкс", second_name: "Tom Hanks" },
    });
    await expect(PersonPage(props("7-wrong", "ru"))).rejects.toMatchObject({
      digest: expect.stringContaining("/ru/people/7-tom-hanks"),
    });
  });

  it("the right address renders the page", async () => {
    vi.stubGlobal("React", { createElement: (type: unknown, props: unknown) => ({ type, props }) });
    fetchPublicPerson.mockResolvedValue({ status: "ok", person });
    await expect(PersonPage(props("7-tom-hanks"))).resolves.toBeTruthy();
    vi.unstubAllGlobals();
  });

  it("head: indexable by default, noindex when the person is not public, noindex when unknown", async () => {
    fetchPublicPerson.mockResolvedValue({ status: "ok", person });
    expect((await generateMetadata(props("7-tom-hanks"))).robots).toBeUndefined();
    fetchPublicPerson.mockResolvedValue({ status: "ok", person: { ...person, public: false } });
    expect((await generateMetadata(props("7-tom-hanks"))).robots).toEqual({
      index: false,
      follow: true,
    });
    fetchPublicPerson.mockResolvedValue({ status: "missing" });
    expect((await generateMetadata(props("7-tom-hanks"))).robots).toEqual({
      index: false,
      follow: false,
    });
  });
});
