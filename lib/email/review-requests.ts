import { and, asc, eq, gte, isNotNull, isNull, lt, notExists, sql } from "drizzle-orm";
import { db } from "../../db";
import { appointment, client, emailLog, review } from "../../db/schema";
import { reviewAskWindow, REVIEW_MAX_ATTEMPTS } from "../review-window";
import { loadSalonConfig } from "../salon-config";
import { sendAppointmentEmail } from "./appointment-email";

// Citas a las que toca pedir la valoración: realizadas antes de hoy (y hace menos de una semana), con
// email, sin pedir todavía, sin valorar y de clientas que no han dicho que no les preguntemos.
export async function findReviewRequests(now: Date, zone: string, limit = 200): Promise<{ id: number; email: string }[]> {
  const window = reviewAskWindow(now, zone);
  if (!window) return [];
  const rows = await db
    .select({ id: appointment.id, email: appointment.clientEmail })
    .from(appointment)
    .innerJoin(client, eq(client.id, appointment.clientId))
    .where(
      and(
        eq(appointment.status, "completed"),
        gte(appointment.endsAt, window.from),
        lt(appointment.endsAt, window.to),
        isNull(appointment.reviewAskedAt),
        isNotNull(appointment.clientEmail),
        isNull(client.reviewEmailsOffAt),
        notExists(db.select({ one: sql`1` }).from(review).where(eq(review.appointmentId, appointment.id))),
        sql`(select count(*) from ${emailLog} where ${emailLog.appointmentId} = ${appointment.id} and ${emailLog.kind} = 'review_request' and ${emailLog.status} = 'failed') < ${REVIEW_MAX_ATTEMPTS}`,
      ),
    )
    .orderBy(asc(appointment.endsAt))
    .limit(limit);
  return rows.map((r) => ({ id: r.id, email: r.email! }));
}

export type ReviewRequestSummary = { checked: number; sent: number; failed: number; skipped: number; disabled?: true };

type SendOptions = NonNullable<Parameters<typeof sendAppointmentEmail>[2]>;

// Se puede ejecutar tantas veces como se quiera: cada cita recibe un solo correo, porque antes de
// enviarlo se apunta en la cita (review_asked_at) y solo una ejecución lo consigue.
export async function sendReviewRequests(
  now: Date = new Date(),
  opts: Omit<SendOptions, "now"> = {},
): Promise<ReviewRequestSummary> {
  const config = opts.config ?? (await loadSalonConfig());
  if (!config.reviews.enabled) return { checked: 0, sent: 0, failed: 0, skipped: 0, disabled: true };

  const due = await findReviewRequests(now, config.timezone);
  const summary: ReviewRequestSummary = { checked: due.length, sent: 0, failed: 0, skipped: 0 };

  for (const { id } of due) {
    const claimed = await db
      .update(appointment)
      .set({ reviewAskedAt: now })
      .where(and(eq(appointment.id, id), eq(appointment.status, "completed"), isNull(appointment.reviewAskedAt)))
      .returning({ id: appointment.id });
    if (claimed.length === 0) {
      summary.skipped++;
      continue;
    }
    const outcome = await sendAppointmentEmail(id, "review_request", { ...opts, config, now });
    if (outcome.ok) {
      summary.sent++;
      continue;
    }
    if (outcome.reason === "send_failed") summary.failed++;
    else summary.skipped++;
    // No salió: se libera para el próximo intento
    await db.update(appointment).set({ reviewAskedAt: null }).where(eq(appointment.id, id));
  }
  return summary;
}
