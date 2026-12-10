/**
 * Browser side of POST /api/realism: sends up to 3 small pictures and returns the model's advisory answer.
 * This is the only request in /label-check that carries anything derived from the user's file.
 */
import { z } from "zod";
import { realismAnswerSchema, type RealismKind, type RealismResponse } from "./realismTypes";

const responseSchema = realismAnswerSchema.extend({ unclear: z.boolean() });

export class RealismRequestError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RealismRequestError";
  }
}

/** Clear, non-technical text for a failed call. The questionnaire keeps working by hand. */
export function realismErrorMessage(status: number, serverMessage?: string): string {
  if (status === 503) return "The AI look isn't switched on right now. You can answer the question yourself.";
  if (status === 429) return serverMessage || "You've used the AI look a lot just now. Try again later, or answer the question yourself.";
  if (status === 400 || status === 413) return "The pictures couldn't be sent. You can answer the question yourself.";
  return "The AI look didn't work this time. You can answer the question yourself.";
}

export async function requestRealism(
  images: readonly string[],
  kind: RealismKind,
  doFetch: typeof fetch = fetch,
): Promise<RealismResponse> {
  let res: Response;
  try {
    res = await doFetch("/api/realism", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ images, kind }),
    });
  } catch {
    throw new RealismRequestError("Couldn't reach the AI look. Check your connection, or answer the question yourself.");
  }
  let data: unknown = null;
  try {
    data = await res.json();
  } catch {
    /* not JSON */
  }
  if (!res.ok) {
    const msg = typeof (data as { error?: unknown } | null)?.error === "string" ? (data as { error: string }).error : undefined;
    throw new RealismRequestError(realismErrorMessage(res.status, res.status === 429 ? msg : undefined));
  }
  const parsed = responseSchema.safeParse(data);
  if (!parsed.success) throw new RealismRequestError(realismErrorMessage(502));
  return parsed.data;
}
