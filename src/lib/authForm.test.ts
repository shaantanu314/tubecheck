import { describe, expect, it } from "vitest";
import { signInSchema, signUpSchema, validateAuthForm } from "./authForm";

describe("validateAuthForm", () => {
  it("accepts valid sign-in and sign-up values and cleans the email", () => {
    expect(validateAuthForm(signInSchema, { email: " Ada@Example.COM ", password: "x" })).toEqual({
      ok: true,
      data: { email: "ada@example.com", password: "x" },
    });
    const up = validateAuthForm(signUpSchema, { name: " Ada ", email: "ada@example.com", password: "12345678" });
    expect(up).toMatchObject({ ok: true, data: { name: "Ada" } });
  });

  it("reports the first error per field", () => {
    const r = validateAuthForm(signUpSchema, { name: "", email: "nope", password: "short" });
    expect(r).toEqual({
      ok: false,
      errors: { name: "Enter your name.", email: "Enter a valid email address.", password: "Use at least 8 characters." },
    });
    const s = validateAuthForm(signInSchema, { email: "", password: "" });
    expect(s.ok).toBe(false);
    if (!s.ok) expect(s.errors.password).toBe("Enter your password.");
  });
});
