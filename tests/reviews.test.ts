import "./test-env"; // tiene que ser el primer import
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { db, pgClient } from "../db";
import {
  appointment, client, emailLog, location, locationService, review, schedule, service, staff, staffService, timeOff, user,
} from "../db/schema";
import es from "../messages/es.json";
import type { EmailMessage, EmailResult } from "../lib/email/driver";
import { findReviewRequests, sendReviewRequests } from "../lib/email/review-requests";
import type { ReviewInput } from "../lib/review-rules";
import {
  countReviewsToAttend, deleteReview, getReviewPage, hideReview, listReviews, markReviewHandled, publicReviews,
  replyToReview, reviewSummary, saveReview, showReview, stopReviewEmails,
} from "../lib/reviews";
import { salonConfigSchema } from "../lib/salon-config";

const ZONE = "Atlantic/Canary";
const base = { name: "Salón de prueba", timezone: ZONE, locales: ["es", "en"], defaultLocale: "es", booking: {} };
const config = salonConfigSchema.parse({ ...base, reviews: { enabled: true, minToShow: 2 } });
const reviewFirst = salonConfigSchema.parse({ ...base, reviews: { enabled: true, minToShow: 1, publish: "review", showStaff: false } });
const lang = { locale: "es", defaultLocale: "es" };

const NOW = new Date("2026-11-10T11:30:00Z");
const DAY = 86_400_000;
const later = (days: number) => new Date(NOW.getTime() + days * DAY);
const USER = "reviews-test-user";

let loc: number;
let svc: number;
let ana: number;
let marta: number;
let n = 0;

type Status = "completed" | "booked" | "no_show" | "cancelled";
async function makeAppointment(o: { status?: Status; endsAt?: Date; email?: string | null; name?: string; staffId?: number; clientId?: number } = {}) {
  n++;
  const name = o.name ?? "Laura Gómez";
  const email = o.email === undefined ? `clienta${n}@example.com` : o.email;
  const clientId =
    o.clientId ?? (await db.insert(client).values({ name, phone: `+3460000${String(n).padStart(4, "0")}`, email }).returning())[0].id;
  const endsAt = o.endsAt ?? new Date("2026-11-09T12:00:00Z");
  // Cada cita, un poco antes que la anterior: la base de datos no deja que se pisen
  const end = new Date(endsAt.getTime() - (o.endsAt ? 0 : n * 600_000));
  const [a] = await db
    .insert(appointment)
    .values({
      locationId: loc, staffId: o.staffId ?? ana, serviceId: svc, clientId, clientName: name, clientEmail: email,
      startsAt: new Date(end.getTime() - 600_000), endsAt: end, status: o.status ?? "completed",
      priceAppliedCents: 3000, source: "web", locale: "es",
    })
    .returning();
  return { id: a.id, token: a.publicToken, clientId };
}

const input = (stars: number, comment: string | null = null, visibility: ReviewInput["visibility"] = "web"): ReviewInput => ({ stars, comment, visibility });
async function reviewed(i: ReviewInput, o: Parameters<typeof makeAppointment>[0] = {}, cfg = config) {
  const a = await makeAppointment(o);
  expect(await saveReview(a.token, i, cfg, NOW)).toEqual({ ok: true });
  const [r] = await db.select().from(review).where(eq(review.appointmentId, a.id));
  return { ...a, reviewId: r.id };
}
const rowOf = async (id: number) => (await db.select().from(review).where(eq(review.id, id)))[0];

function fakeSender(result: EmailResult = { ok: true, id: "prov-1" }) {
  const sent: EmailMessage[] = [];
  return { sent, send: async (m: EmailMessage) => (sent.push(m), result) };
}
const ask = (send: (m: EmailMessage) => Promise<EmailResult>, now = NOW, cfg = config) =>
  sendReviewRequests(now, { send, config: cfg, loadMessagesFor: async () => es });

beforeAll(async () => {
  await migrate(db, { migrationsFolder: "./drizzle" });
  await db.delete(appointment);
  await db.delete(timeOff);
  await db.delete(schedule);
  await db.delete(locationService);
  await db.delete(staffService);
  await db.delete(client);
  await db.delete(staff);
  await db.delete(service);
  await db.delete(location);
  await db.delete(user).where(eq(user.id, USER));

  loc = (await db.insert(location).values({ name: "Local de prueba", slug: "local" }).returning())[0].id;
  svc = (await db.insert(service).values({ name: "Laminado", durationMin: 60, priceCents: 3000 }).returning())[0].id;
  const people = await db.insert(staff).values([{ name: "Ana" }, { name: "Marta" }]).returning();
  [ana, marta] = people.map((p) => p.id);
  await db.insert(user).values({ id: USER, name: "Dirección", email: "reviews-test@example.com" });
}, 30_000);

beforeEach(async () => {
  await db.delete(appointment); // valoraciones y correos se borran en cascada
  await db.delete(client);
});

afterAll(async () => {
  await db.delete(user).where(eq(user.id, USER));
  await pgClient.end();
});

describe("pedir la valoración", () => {
  it("un solo correo por cita realizada, al día siguiente", async () => {
    const a = await makeAppointment();
    const { sent, send } = fakeSender();
    expect(await ask(send)).toEqual({ checked: 1, sent: 1, failed: 0, skipped: 0 });
    expect(sent[0].text).toContain(`/es/review/${a.token}?stars=5`);
    expect(await ask(send, later(1))).toMatchObject({ checked: 0, sent: 0 });
    expect(sent).toHaveLength(1);
  });

  it("dos ejecuciones a la vez no lo mandan dos veces", async () => {
    await makeAppointment();
    const { sent, send } = fakeSender();
    await Promise.all([ask(send), ask(send)]);
    expect(sent).toHaveLength(1);
  });

  it("no a las de hoy, antiguas, sin realizar, sin email, ya valoradas ni a quien pidió la baja", async () => {
    await makeAppointment({ endsAt: new Date("2026-11-10T10:00:00Z") });
    await makeAppointment({ endsAt: new Date("2026-11-01T10:00:00Z") });
    await makeAppointment({ status: "booked" });
    await makeAppointment({ status: "no_show" });
    await makeAppointment({ status: "cancelled" });
    await makeAppointment({ email: null });
    await reviewed(input(5));
    const off = await makeAppointment();
    expect(await stopReviewEmails(off.token, NOW)).toBe(true);
    await makeAppointment({ clientId: off.clientId, staffId: marta }); // la baja vale para todas sus citas
    expect(await findReviewRequests(NOW, ZONE)).toEqual([]);
  });

  it("si el envío falla se reintenta, hasta 3 veces", async () => {
    const a = await makeAppointment();
    const { sent, send } = fakeSender({ ok: false, error: "caído" });
    for (let i = 0; i < 4; i++) await ask(send);
    expect(sent).toHaveLength(3);
    expect(await db.$count(emailLog, eq(emailLog.appointmentId, a.id))).toBe(3);
  });

  it("apagado, nada", async () => {
    await makeAppointment();
    const { sent, send } = fakeSender();
    expect(await ask(send, NOW, salonConfigSchema.parse(base))).toMatchObject({ disabled: true });
    expect(sent).toHaveLength(0);
  });
});

describe("la clienta", () => {
  it("escribe, cambia y borra la suya con su enlace", async () => {
    const a = await makeAppointment();
    expect((await getReviewPage(a.token, lang, NOW))?.review).toBeNull();
    await saveReview(a.token, input(3, "Bien"), config, NOW);
    await saveReview(a.token, input(4, "Muy bien", "anonymous"), config, later(1));
    expect(await getReviewPage(a.token, lang, NOW)).toMatchObject({
      state: "open", staffName: "Ana", serviceName: "Laminado", locationSlug: "local",
      review: { stars: 4, comment: "Muy bien", visibility: "anonymous" },
    });
    expect(await db.$count(review)).toBe(1);
    expect(await deleteReview(a.token, NOW)).toEqual({ ok: true });
    expect(await db.$count(review)).toBe(0);
  });

  it("no puede sin cita realizada, fuera de plazo ni con otro enlace", async () => {
    const booked = await makeAppointment({ status: "booked" });
    expect(await saveReview(booked.token, input(5), config, NOW)).toEqual({ ok: false, reason: "not_open" });
    const a = await reviewed(input(5));
    expect(await saveReview(a.token, input(1), config, later(40))).toEqual({ ok: false, reason: "not_open" });
    expect(await deleteReview(a.token, later(40))).toEqual({ ok: false, reason: "not_open" });
    for (const bad of ["nada", "00000000-0000-4000-8000-000000000000"]) {
      expect(await saveReview(bad, input(5), config, NOW)).toEqual({ ok: false, reason: "not_found" });
      expect(await getReviewPage(bad, lang, NOW)).toBeNull();
      expect(await stopReviewEmails(bad, NOW)).toBe(false);
    }
  });

  it("si cambia un comentario oculto, sigue oculto y vuelve a estar por atender", async () => {
    const r = await reviewed(input(1, "Insulto"));
    await hideReview(r.reviewId, "insults", USER, NOW);
    expect(await countReviewsToAttend()).toBe(0);
    await saveReview(r.token, input(1, "Otra cosa"), config, later(1));
    expect((await rowOf(r.reviewId)).hiddenAt).not.toBeNull();
    expect(await countReviewsToAttend()).toBe(1);
  });
});

describe("la web", () => {
  it("nada hasta tener las mínimas; las privadas no cuentan", async () => {
    await reviewed(input(5, "Genial"));
    await reviewed(input(1, "Mal", "private"));
    expect(await publicReviews(config, lang)).toBeNull();
    await reviewed(input(4));
    const web = await publicReviews(config, lang);
    expect(web).toMatchObject({ count: 2, average: 4.5 });
    expect(web?.reviews.map((r) => r.comment)).toEqual(["Genial"]); // sin comentario no hay tarjeta
  });

  it("nombre e inicial, o ninguno; nunca el apellido", async () => {
    await reviewed(input(5, "A"));
    await reviewed(input(5, "B", "anonymous"));
    const web = await publicReviews(config, lang);
    expect(web?.reviews.map((r) => [r.comment, r.name, r.staffName]).sort()).toEqual([["A", "Laura G.", "Ana"], ["B", null, "Ana"]]);
    expect(JSON.stringify(web)).not.toContain("Gómez");
  });

  it("ocultar quita el comentario, pero las estrellas siguen contando", async () => {
    const bad = await reviewed(input(1, "Su teléfono es…"));
    await reviewed(input(5, "Genial"));
    await hideReview(bad.reviewId, "personal_data", USER, NOW);
    expect(await publicReviews(config, lang)).toMatchObject({ count: 2, average: 3, reviews: [{ comment: "Genial" }] });
    await showReview(bad.reviewId, NOW);
    expect((await publicReviews(config, lang))?.reviews).toHaveLength(2);
  });

  it("si el salón las revisa antes: cuentan ya, y el comentario sale al publicarlo", async () => {
    const r = await reviewed(input(5, "Genial"), {}, reviewFirst);
    expect(await publicReviews(reviewFirst, lang)).toMatchObject({ count: 1, reviews: [] });
    expect(await listReviews("todo", { limit: 10 })).toMatchObject([{ waiting: true }]);
    await showReview(r.reviewId, NOW);
    expect(await publicReviews(reviewFirst, lang)).toMatchObject({ reviews: [{ comment: "Genial", staffName: null }] });
    // Un comentario nuevo vuelve a esperar; cambiar solo las estrellas, no
    await saveReview(r.token, input(4, "Genial"), reviewFirst, NOW);
    expect((await publicReviews(reviewFirst, lang))?.reviews).toHaveLength(1);
    await saveReview(r.token, input(4, "Otro texto"), reviewFirst, NOW);
    expect((await publicReviews(reviewFirst, lang))?.reviews).toEqual([]);
  });
});

describe("el panel", () => {
  it("por atender: con comentario o malas privadas, hasta responder, ocultar o marcarla", async () => {
    const a = await reviewed(input(5, "Genial"));
    const b = await reviewed(input(2, null, "private"));
    await reviewed(input(5));
    await reviewed(input(5, null, "private"));
    expect(await countReviewsToAttend()).toBe(2);
    expect(await replyToReview(a.reviewId, "Gracias", USER, NOW)).toBe(true);
    expect(await markReviewHandled(b.reviewId, NOW)).toBe(true);
    expect(await countReviewsToAttend()).toBe(0);
    expect(await rowOf(a.reviewId)).toMatchObject({ reply: "Gracias", repliedBy: USER });
    expect(await replyToReview(a.reviewId, null, USER, NOW)).toBe(true);
    expect(await rowOf(a.reviewId)).toMatchObject({ reply: null, repliedBy: null });
  });

  it("no se responde ni se oculta una privada, ni una sin comentario", async () => {
    for (const i of [input(1, "Mal", "private"), input(1)]) {
      const r = await reviewed(i);
      expect(await replyToReview(r.reviewId, "Hola", USER, NOW)).toBe(false);
      expect(await hideReview(r.reviewId, "insults", USER, NOW)).toBe(false);
    }
  });

  it("resumen, pestañas y filtro por profesional", async () => {
    await reviewed(input(5, "A"));
    await reviewed(input(2, "B", "private"), { staffId: marta });
    const s = await reviewSummary();
    expect(s).toMatchObject({ average: 3.5, webAverage: 5, webCount: 1, counts: { all: 2, todo: 2, low: 1, hidden: 0 } });
    expect(s.byStars.map((b) => b.count)).toEqual([1, 0, 0, 1, 0]);
    expect(s.byStaff).toMatchObject([{ name: "Ana", average: 5, count: 1 }, { name: "Marta", average: 2, count: 1 }]);
    expect((await listReviews("all", { staffId: marta, limit: 10 })).map((r) => r.comment)).toEqual(["B"]);
    expect((await listReviews("low", { limit: 10 })).map((r) => r.comment)).toEqual(["B"]);
  });
});
