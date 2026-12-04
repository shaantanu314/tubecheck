// @vitest-environment node
import { describe, expect, it, vi } from "vitest";

const handler = vi.fn();
const getAuth = vi.fn();
vi.mock("@/lib/auth", () => ({ getAuth: () => getAuth() }));

import { GET, POST } from "./route";

describe("/api/auth/[...all]", () => {
  it("hands the request to Better Auth", async () => {
    handler.mockResolvedValue(new Response("ok", { status: 200 }));
    getAuth.mockResolvedValue({ handler });
    const req = new Request("http://localhost/api/auth/get-session");
    expect((await GET(req)).status).toBe(200);
    expect((await POST(req)).status).toBe(200);
    expect(handler).toHaveBeenCalledWith(req);
  });

  it("answers 503 JSON, not a crash, when auth can't start (missing env or database)", async () => {
    getAuth.mockRejectedValue(new Error("MONGODB_URI is not set"));
    const res = await POST(new Request("http://localhost/api/auth/sign-in/email", { method: "POST" }));
    expect(res.status).toBe(503);
    expect(JSON.stringify(await res.json())).not.toContain("MONGODB_URI");
  });
});
