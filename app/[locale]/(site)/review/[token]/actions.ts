"use server";

import { parseReviewInput } from "@/lib/review-rules";
import { deleteReview, saveReview, stopReviewEmails, type ReviewWriteResult } from "@/lib/reviews";
import { loadSalonConfig } from "@/lib/salon-config";

export type ReviewActionResult = { ok: true } | { ok: false; error: "invalid" | "notFound" | "closed" | "server" };

// La clienta valora su cita desde su enlace. No hay sesión: el permiso es el token secreto de la
// cita. Que esté realizada y en plazo lo comprueba lib/reviews.ts, no el navegador.
async function run(what: string, write: () => Promise<ReviewWriteResult>): Promise<ReviewActionResult> {
  try {
    const result = await write();
    if (result.ok) return { ok: true };
    return { ok: false, error: result.reason === "not_found" ? "notFound" : "closed" };
  } catch (error) {
    console.error(`[reviews] ${what}`, error);
    return { ok: false, error: "server" };
  }
}

export async function saveReviewAction(token: string, raw: unknown): Promise<ReviewActionResult> {
  const input = parseReviewInput(raw);
  if (!input) return { ok: false, error: "invalid" };
  return run("guardar", async () => saveReview(token, input, await loadSalonConfig(), new Date()));
}

export async function deleteReviewAction(token: string): Promise<ReviewActionResult> {
  return run("borrar", () => deleteReview(token, new Date()));
}

export async function stopReviewEmailsAction(token: string): Promise<ReviewActionResult> {
  return run("baja", async () =>
    (await stopReviewEmails(token, new Date())) ? { ok: true } : { ok: false, reason: "not_found" },
  );
}
