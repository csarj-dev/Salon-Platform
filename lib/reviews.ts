// Valoraciones de las citas: lo que escribe la clienta, lo que sale en la web y lo que ve el panel.
import { and, asc, desc, eq, inArray, isNotNull, isNull, lte, ne, or, sql, type SQL } from "drizzle-orm";
import { db } from "../db";
import { appointment, client, location, review, service, staff } from "../db/schema";
import { withServiceNames, type ServiceNamesLocale } from "./appointment-services";
import {
  publicName, reviewLinkState, type HideReason, type ReviewInput, type ReviewVisibility,
} from "./review-rules";
import type { SalonConfig } from "./salon-config";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// ───────── La clienta, desde su enlace ─────────

async function appointmentByToken(token: string) {
  if (typeof token !== "string" || !UUID.test(token)) return null;
  const [row] = await db
    .select({
      id: appointment.id,
      clientId: appointment.clientId,
      clientName: appointment.clientName,
      status: appointment.status,
      startsAt: appointment.startsAt,
      endsAt: appointment.endsAt,
      reviewAskedAt: appointment.reviewAskedAt,
      serviceName: service.name,
      staffName: staff.name,
      locationSlug: location.slug,
      emailsOff: sql<boolean>`${client.reviewEmailsOffAt} is not null`,
    })
    .from(appointment)
    .innerJoin(client, eq(client.id, appointment.clientId))
    .innerJoin(service, eq(service.id, appointment.serviceId))
    .innerJoin(staff, eq(staff.id, appointment.staffId))
    .innerJoin(location, eq(location.id, appointment.locationId))
    .where(eq(appointment.publicToken, token.toLowerCase()));
  return row ?? null;
}

export async function getReviewPage(token: string, lang: ServiceNamesLocale, now: Date) {
  const appt = await appointmentByToken(token);
  if (!appt) return null;
  const [[named], [mine]] = await Promise.all([
    withServiceNames([appt], lang),
    db
      .select({ stars: review.stars, comment: review.comment, visibility: review.visibility, hiddenAt: review.hiddenAt, approvedAt: review.approvedAt })
      .from(review)
      .where(eq(review.appointmentId, appt.id)),
  ]);
  return {
    ...named,
    state: reviewLinkState(appt, now),
    review: mine ? { ...mine, visibility: mine.visibility as ReviewVisibility } : null,
  };
}
export type ReviewPage = NonNullable<Awaited<ReturnType<typeof getReviewPage>>>;

export type ReviewWriteResult = { ok: true } | { ok: false; reason: "not_found" | "not_open" };

// Escribe la valoración o cambia la que ya había. Si cambia algo, el equipo vuelve a tenerla por
// atender (y por aprobar el comentario, si el salón los revisa antes); si estaba oculto, sigue oculto.
export async function saveReview(
  token: string, input: ReviewInput, config: Pick<SalonConfig, "reviews">, now: Date,
): Promise<ReviewWriteResult> {
  const appt = await appointmentByToken(token);
  if (!appt) return { ok: false, reason: "not_found" };
  if (reviewLinkState(appt, now) !== "open") return { ok: false, reason: "not_open" };

  const approvedAt = config.reviews.publish === "auto" ? now : null;
  const sameComment = sql`${review.comment} is not distinct from excluded.comment`;
  await db
    .insert(review)
    .values({ appointmentId: appt.id, ...input, createdAt: now, updatedAt: now, approvedAt })
    .onConflictDoUpdate({
      target: review.appointmentId,
      set: {
        ...input,
        updatedAt: now,
        approvedAt: sql`case when ${sameComment} then ${review.approvedAt} else excluded.approved_at end`,
        handledAt: sql`case when ${sameComment} and ${review.stars} = excluded.stars and ${review.visibility} = excluded.visibility then ${review.handledAt} end`,
      },
    });
  return { ok: true };
}

export async function deleteReview(token: string, now: Date): Promise<ReviewWriteResult> {
  const appt = await appointmentByToken(token);
  if (!appt) return { ok: false, reason: "not_found" };
  if (reviewLinkState(appt, now) !== "open") return { ok: false, reason: "not_open" };
  await db.delete(review).where(eq(review.appointmentId, appt.id));
  return { ok: true };
}

// «No recibir más estos correos»: vale para todas las citas de esa clienta y no caduca
export async function stopReviewEmails(token: string, now: Date): Promise<boolean> {
  const appt = await appointmentByToken(token);
  if (!appt) return false;
  await db
    .update(client)
    .set({ reviewEmailsOffAt: now })
    .where(and(eq(client.id, appt.clientId), isNull(client.reviewEmailsOffAt)));
  return true;
}

// ───────── La web pública ─────────

// Cuentan en la media de la web: todas menos las «solo para el salón», también las ocultas
const counted = ne(review.visibility, "private");

export type PublicReview = {
  id: number;
  stars: number;
  comment: string;
  name: string | null; // null = la clienta no quiere que salga su nombre
  serviceName: string;
  staffName: string | null;
  startsAt: Date;
  reply: string | null;
};

// null = todavía no hay suficientes para enseñarlas
export async function publicReviews(
  config: Pick<SalonConfig, "reviews">, lang: ServiceNamesLocale, limit = 30,
): Promise<{ average: number; count: number; reviews: PublicReview[] } | null> {
  if (!config.reviews.enabled) return null;
  const [total] = await db
    .select({ count: sql<number>`count(*)::int`, average: sql<number>`coalesce(avg(${review.stars}), 0)::float` })
    .from(review)
    .where(counted);
  if (total.count < config.reviews.minToShow) return null;

  const rows = await db
    .select({
      reviewId: review.id,
      id: appointment.id,
      stars: review.stars,
      comment: review.comment,
      visibility: review.visibility,
      reply: review.reply,
      clientName: appointment.clientName,
      serviceName: service.name,
      staffName: staff.name,
      startsAt: appointment.startsAt,
    })
    .from(review)
    .innerJoin(appointment, eq(appointment.id, review.appointmentId))
    .innerJoin(service, eq(service.id, appointment.serviceId))
    .innerJoin(staff, eq(staff.id, appointment.staffId))
    .where(and(counted, isNotNull(review.comment), isNotNull(review.approvedAt), isNull(review.hiddenAt)))
    .orderBy(desc(review.createdAt), desc(review.id))
    .limit(limit);

  return {
    ...total,
    reviews: (await withServiceNames(rows, lang)).map((r) => ({
      id: r.reviewId,
      stars: r.stars,
      comment: r.comment ?? "",
      name: r.visibility === "web" ? publicName(r.clientName) : null,
      serviceName: r.serviceName,
      staffName: config.reviews.showStaff ? r.staffName : null,
      startsAt: r.startsAt,
      reply: r.reply,
    })),
  };
}

// ───────── El panel ─────────

export const REVIEW_TABS = ["all", "todo", "low", "hidden"] as const;
export type ReviewTab = (typeof REVIEW_TABS)[number];

const waitingApproval = and(counted, isNotNull(review.comment), isNull(review.approvedAt), isNull(review.hiddenAt)) as SQL;
// Por atender: con comentario, o mala nota que solo ve el salón; hasta responder, ocultar o marcarla
const todo = or(
  and(isNull(review.handledAt), or(isNotNull(review.comment), and(eq(review.visibility, "private"), lte(review.stars, 3)))),
  waitingApproval,
) as SQL;
const TAB_WHERE: Record<ReviewTab, SQL | undefined> = {
  all: undefined,
  todo,
  low: lte(review.stars, 3),
  hidden: isNotNull(review.hiddenAt),
};

export async function countReviewsToAttend(): Promise<number> {
  return db.$count(review, todo);
}

export async function reviewSummary() {
  const average = sql<number>`coalesce(avg(${review.stars}), 0)::float`;
  const count = sql<number>`count(*)::int`;
  const [[totals], byStars, byStaff] = await Promise.all([
    db
      .select({
        all: count,
        average,
        webCount: sql<number>`(count(*) filter (where ${counted}))::int`,
        webAverage: sql<number>`coalesce(avg(${review.stars}) filter (where ${counted}), 0)::float`,
        todo: sql<number>`(count(*) filter (where ${todo}))::int`,
        low: sql<number>`(count(*) filter (where ${lte(review.stars, 3)}))::int`,
        hidden: sql<number>`(count(*) filter (where ${isNotNull(review.hiddenAt)}))::int`,
      })
      .from(review),
    db.select({ stars: review.stars, count }).from(review).groupBy(review.stars),
    db
      .select({ staffId: staff.id, name: staff.name, average, count })
      .from(review)
      .innerJoin(appointment, eq(appointment.id, review.appointmentId))
      .innerJoin(staff, eq(staff.id, appointment.staffId))
      .groupBy(staff.id, staff.name)
      .orderBy(asc(staff.name)),
  ]);
  return {
    average: totals.average,
    webAverage: totals.webAverage,
    webCount: totals.webCount,
    counts: { all: totals.all, todo: totals.todo, low: totals.low, hidden: totals.hidden } satisfies Record<ReviewTab, number>,
    byStars: [5, 4, 3, 2, 1].map((stars) => ({ stars, count: byStars.find((b) => b.stars === stars)?.count ?? 0 })),
    byStaff,
  };
}

export async function listReviews(tab: ReviewTab, opts: { staffId?: number; limit: number }) {
  const rows = await db
    .select({
      reviewId: review.id,
      id: appointment.id,
      clientId: appointment.clientId,
      clientName: appointment.clientName,
      clientPhone: client.phone,
      stars: review.stars,
      comment: review.comment,
      visibility: review.visibility,
      createdAt: review.createdAt,
      reply: review.reply,
      hiddenAt: review.hiddenAt,
      hiddenReason: review.hiddenReason,
      waiting: sql<boolean>`${waitingApproval}`,
      todo: sql<boolean>`${todo}`,
      serviceName: service.name,
      staffName: staff.name,
    })
    .from(review)
    .innerJoin(appointment, eq(appointment.id, review.appointmentId))
    .innerJoin(client, eq(client.id, appointment.clientId))
    .innerJoin(service, eq(service.id, appointment.serviceId))
    .innerJoin(staff, eq(staff.id, appointment.staffId))
    .where(and(TAB_WHERE[tab], opts.staffId === undefined ? undefined : eq(appointment.staffId, opts.staffId)))
    .orderBy(desc(review.createdAt), desc(review.id))
    .limit(opts.limit);
  return withServiceNames(rows);
}
export type PanelReview = Awaited<ReturnType<typeof listReviews>>[number];

const changed = async (query: Promise<{ id: number }[]>) => (await query).length > 0;
const isPublic = inArray(review.visibility, ["web", "anonymous"]);

// Responder (o cambiar la respuesta; null = quitarla). Solo a las que se ven en la web.
export function replyToReview(id: number, reply: string | null, userId: string, now: Date): Promise<boolean> {
  return changed(
    db
      .update(review)
      .set(
        reply === null
          ? { reply: null, repliedAt: null, repliedBy: null }
          : { reply, repliedAt: now, repliedBy: userId, handledAt: now },
      )
      .where(and(eq(review.id, id), isPublic, isNotNull(review.comment)))
      .returning({ id: review.id }),
  );
}

// Oculta el comentario (y nuestra respuesta). Las estrellas siguen contando en la media.
export function hideReview(id: number, reason: HideReason, userId: string, now: Date): Promise<boolean> {
  return changed(
    db
      .update(review)
      .set({ hiddenAt: now, hiddenReason: reason, hiddenBy: userId, handledAt: now })
      .where(and(eq(review.id, id), isPublic, isNotNull(review.comment), isNull(review.hiddenAt)))
      .returning({ id: review.id }),
  );
}

// Volver a enseñar un comentario oculto, o publicar uno que esperaba el visto bueno
export function showReview(id: number, now: Date): Promise<boolean> {
  return changed(
    db
      .update(review)
      .set({ hiddenAt: null, hiddenReason: null, hiddenBy: null, approvedAt: sql`coalesce(${review.approvedAt}, ${now.toISOString()}::timestamptz)` })
      .where(and(eq(review.id, id), isPublic))
      .returning({ id: review.id }),
  );
}

export function markReviewHandled(id: number, now: Date): Promise<boolean> {
  return changed(db.update(review).set({ handledAt: now }).where(eq(review.id, id)).returning({ id: review.id }));
}
