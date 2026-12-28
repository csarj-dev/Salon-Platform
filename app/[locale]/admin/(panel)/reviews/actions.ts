"use server";

import { revalidatePath } from "next/cache";
import { getLocale } from "next-intl/server";
import { cleanText, HIDE_REASONS } from "@/lib/review-rules";
import { hideReview, markReviewHandled, replyToReview, showReview } from "@/lib/reviews";
import { requireStaff } from "@/lib/session";

export type ReviewPanelResult = { ok: true } | { ok: false; error: "invalid" | "notFound" | "server" };

const INVALID = { ok: false, error: "invalid" } as const;
const isId = (id: unknown): id is number => typeof id === "number" && Number.isInteger(id) && id > 0;

// Lo común: permiso, id, errores y refrescar la lista y el contador del menú
async function run(id: unknown, write: (id: number, userId: string, now: Date) => Promise<boolean>): Promise<ReviewPanelResult> {
  const locale = await getLocale();
  const { user } = await requireStaff(locale, "reviews.manage");
  if (!isId(id)) return INVALID;
  try {
    if (!(await write(id, user.id, new Date()))) return { ok: false, error: "notFound" };
  } catch (error) {
    console.error("[reviews] panel", error);
    return { ok: false, error: "server" };
  }
  revalidatePath(`/${locale}/admin/reviews`);
  return { ok: true };
}

// Respuesta vacía = quitarla
export async function replyToReviewAction(id: number, raw: string): Promise<ReviewPanelResult> {
  const reply = typeof raw === "string" ? cleanText(raw) : undefined;
  if (reply === undefined) return INVALID;
  return run(id, (reviewId, userId, now) => replyToReview(reviewId, reply, userId, now));
}

export async function hideReviewAction(id: number, raw: string): Promise<ReviewPanelResult> {
  const reason = HIDE_REASONS.find((r) => r === raw);
  if (!reason) return INVALID;
  return run(id, (reviewId, userId, now) => hideReview(reviewId, reason, userId, now));
}

export async function showReviewAction(id: number): Promise<ReviewPanelResult> {
  return run(id, (reviewId, _userId, now) => showReview(reviewId, now));
}

export async function markReviewHandledAction(id: number): Promise<ReviewPanelResult> {
  return run(id, (reviewId, _userId, now) => markReviewHandled(reviewId, now));
}
