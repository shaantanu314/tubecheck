// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const getSession = vi.fn();
vi.mock("./auth", () => ({ getAuth: async () => ({ api: { getSession } }) }));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ cookie: "from=next-headers" }) }));
const redirect = vi.fn((url: string) => {
  throw new Error(`REDIRECT:${url}`);
});
vi.mock("next/navigation", () => ({ redirect: (url: string) => redirect(url) }));

import { getSessionUser, requirePageUser, requireUser, unauthorizedResponse, UnauthorizedError } from "./session";
import { safeNextPath } from "./nextPath";

beforeEach(() => {
  getSession.mockReset();
  redirect.mockClear();
});

describe("requireUser", () => {
  it("returns the signed-in user, reading the headers it is given", async () => {
    getSession.mockResolvedValue({ user: { id: "u1", email: "a@b.co", name: "A", image: null }, session: {} });
    const headers = new Headers({ cookie: "x=1" });
    await expect(requireUser(headers)).resolves.toEqual({ id: "u1", email: "a@b.co", name: "A", image: null });
    expect(getSession).toHaveBeenCalledWith({ headers });
  });

  it("throws UnauthorizedError (status 401) when signed out", async () => {
    getSession.mockResolvedValue(null);
    const err = await requireUser(new Headers()).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(UnauthorizedError);
    expect((err as UnauthorizedError).status).toBe(401);
    expect((await unauthorizedResponse().json()).error).toMatch(/sign in/i);
    expect(unauthorizedResponse().status).toBe(401);
  });

  it("falls back to the current request's headers (server components)", async () => {
    getSession.mockResolvedValue({ user: { id: "u2", email: "c@d.co", name: "C" } });
    const user = await getSessionUser();
    expect(user?.image).toBeNull();
    expect((getSession.mock.calls[0][0].headers as Headers).get("cookie")).toBe("from=next-headers");
  });
});

describe("requirePageUser", () => {
  it("redirects to /sign-in with the return path when signed out", async () => {
    getSession.mockResolvedValue(null);
    await expect(requirePageUser("/dashboard/abc")).rejects.toThrow("REDIRECT:/sign-in?next=%2Fdashboard%2Fabc");
  });

  it("returns the user when signed in", async () => {
    getSession.mockResolvedValue({ user: { id: "u1", email: "a@b.co", name: "A" } });
    await expect(requirePageUser("/dashboard")).resolves.toMatchObject({ id: "u1" });
    expect(redirect).not.toHaveBeenCalled();
  });
});

describe("safeNextPath", () => {
  it("only allows same-site paths", () => {
    expect(safeNextPath("/dashboard/x?y=1")).toBe("/dashboard/x?y=1");
    for (const bad of [
      "https://evil.example",
      "//evil.example",
      "/\\evil",
      "javascript:alert(1)",
      "",
      null,
      undefined,
      "/\t/evil.example",
      "/\n/evil.example",
      "/\r/evil.example",
      "/ /evil.example",
      "/\u0000/evil.example",
      "/%09/evil.example",
      "/%2F/evil.example",
    ]) {
      expect(safeNextPath(bad)).toBe("/dashboard");
    }
    expect(safeNextPath("nope", "/check")).toBe("/check");
    expect(safeNextPath("/check")).toBe("/check");
    expect(safeNextPath("/dashboard/UCabc?scan=64b7f0c2a1d3e4f5a6b7c8d9#top")).toBe("/dashboard/UCabc?scan=64b7f0c2a1d3e4f5a6b7c8d9#top");
  });
});
