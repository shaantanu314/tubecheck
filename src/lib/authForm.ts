import { z } from "zod";

/** Validation for the sign-in and sign-up forms (pure, so it runs in the browser and in tests). */

const email = z.string().trim().toLowerCase().max(254, "That email is too long.").pipe(z.email("Enter a valid email address."));
const password = z
  .string()
  .min(8, "Use at least 8 characters.")
  .max(128, "Use at most 128 characters.");

export const signInSchema = z.object({ email, password: z.string().min(1, "Enter your password.").max(128) });
export const signUpSchema = z.object({
  name: z.string().trim().min(1, "Enter your name.").max(80, "Use at most 80 characters."),
  email,
  password,
});

export type FieldErrors = Partial<Record<"name" | "email" | "password", string>>;

/** First error per field, or null when the values are valid (`data` is the cleaned input). */
export function validateAuthForm<T extends z.ZodType>(
  schema: T,
  values: unknown,
): { ok: true; data: z.infer<T> } | { ok: false; errors: FieldErrors } {
  const parsed = schema.safeParse(values);
  if (parsed.success) return { ok: true, data: parsed.data };
  const errors: FieldErrors = {};
  for (const issue of parsed.error.issues) {
    const key = issue.path[0];
    if ((key === "name" || key === "email" || key === "password") && !errors[key]) errors[key] = issue.message;
  }
  return { ok: false, errors };
}
