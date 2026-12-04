import "./test-env"; // tiene que ser el primer import
import { describe, it, expect, beforeAll, beforeEach, afterAll } from "vitest";
import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { db, pgClient } from "../db";
import {
  appointment, client, emailLog, koiboxServiceMap, location, locationService, schedule,
  service, staff, staffService, timeOff,
} from "../db/schema";
import { createAppointment, type BookingOptions } from "../lib/booking";
import { createKoiboxClient, type KoiboxApi } from "../lib/koibox/client";
import { createFakeKoibox, type FakeKoibox } from "../lib/koibox/fake";
import { KoiboxError, RateLimiter } from "../lib/koibox/limits";
import { KOIBOX_STATUS } from "../lib/koibox/statuses";
import { findPendingKoiboxWork, pushAppointmentToKoibox, type KoiboxApiFor } from "../lib/koibox-sync";
import {
  KOIBOX_CANCEL_REASON, checkKoiboxAppointment, findKoiboxChanges,
} from "../lib/koibox-changes";
import { handleKoiboxWebhook } from "../lib/koibox-webhook";
import { salonConfigSchema } from "../lib/salon-config";

// Recepción anula o cambia de hora en Koibox una cita que se reservó por la web: se lee y se aplica
// aquí (lib/koibox-changes.ts). Mismo montaje que tests/koibox-sync.test.ts.
const config = salonConfigSchema.parse({
  name: "Salón de prueba",
  timezone: "Atlantic/Canary",
  locales: ["es"],
  defaultLocale: "es",
  booking: { availability: "koibox" },
  koibox: {
    accounts: {
      salon: {
        label: "Salón",
        keyEnv: "KOIBOX_KEY_SALON",
        // Ids de las etiquetas de la web en esta cuenta
        tags: { paymentPending: 605, depositPaid: 606, paidInFull: 607, depositSaved: 608 },
      },
    },
  },
});
const bookingOpts: BookingOptions = {
  zone: "Atlantic/Canary",
  stepMin: 30,
  bufferMin: 0,
  minNoticeHours: 2,
  maxDaysAhead: 60,
  depositHoldHours: 24,
  availability: "koibox",
};

const NOW = new Date("2026-10-29T10:00:00Z");
const MON = "2026-11-02"; // lunes; en Canarias, UTC+0
const at = (hhmm: string) => new Date(`${MON}T${hhmm}:00Z`);

let ids: { loc: number; laminado: number; lifting: number; lucia: number; nerea: number };
let fake: FakeKoibox;
let api: KoiboxApi;
let apiFor: KoiboxApiFor;

async function wipe() {
  await db.delete(appointment);
  await db.delete(timeOff);
  await db.delete(schedule);
  await db.delete(locationService);
  await db.delete(staffService);
  await db.delete(client);
  await db.delete(staff);
  await db.delete(service); // sus ids de Koibox caen en cascada
  await db.delete(location);
}

beforeAll(async () => {
  await migrate(db, { migrationsFolder: "./drizzle" });
  await wipe();
  const [loc] = await db.insert(location).values({ name: "Koibox cancel test", slug: "koibox-cancel-test" }).returning();
  const [laminado, lifting] = await db
    .insert(service)
    .values([
      { name: "Laminado de cejas", durationMin: 60, priceCents: 4500 },
      { name: "Lifting de pestañas", durationMin: 60, priceCents: 5500, depositCents: 1500 },
    ])
    .returning();
  const [lucia, nerea] = await db
    .insert(staff)
    .values([{ name: "Lucía", koiboxAccount: "salon", koiboxUserId: 11 }, { name: "Nerea" }])
    .returning();
  await db.insert(locationService).values([laminado, lifting].map((s) => ({ locationId: loc.id, serviceId: s.id })));
  await db.insert(staffService).values(
    [lucia, nerea].flatMap((m) => [laminado, lifting].map((s) => ({ staffId: m.id, serviceId: s.id }))),
  );
  await db.insert(koiboxServiceMap).values([
    { serviceId: laminado.id, account: "salon", koiboxServiceId: 501 },
    { serviceId: lifting.id, account: "salon", koiboxServiceId: 502 },
  ]);
  ids = { loc: loc.id, laminado: laminado.id, lifting: lifting.id, lucia: lucia.id, nerea: nerea.id };
}, 30_000);

beforeEach(async () => {
  await db.delete(appointment);
  await db.delete(client);
  fake = createFakeKoibox({
    salon: {
      users: [{ id: 11, name: "Lucía", from: "09:00", to: "20:00" }],
      services: [
        { id: 501, name: "Laminado", duration: "01:00:00", userIds: [11] },
        { id: 502, name: "Lifting", duration: "01:00:00", userIds: [11] },
      ],
      // Clienta que ya existe en Koibox, con el móvil escrito con espacios por recepción
      clients: [{ id: 900, nombre: "Marta", movil: "611 222 333", email: "marta@example.com" }],
    },
  });
  api = createKoiboxClient({ apiKey: "salon", fetchImpl: fake.fetch, limiter: new RateLimiter(1000) });
  apiFor = () => api;
});

afterAll(async () => {
  await wipe();
  await pgClient.end();
});

async function book(
  hhmm: string,
  who: { name: string; phone: string; email?: string } = { name: "Laura Gómez", phone: "600111222", email: "laura@example.com" },
  extra: { serviceId?: number; staffId?: number; source?: "web" | "phone" } = {},
) {
  const r = await createAppointment(
    {
      locationId: ids.loc,
      serviceId: extra.serviceId ?? ids.laminado,
      staffId: extra.staffId ?? ids.lucia,
      startsAt: at(hhmm),
      source: extra.source ?? "web",
      consent: true,
      depositTermsAccepted: true,
      client: who,
    },
    bookingOpts,
    NOW,
  );
  if (!r.ok) throw new Error(`No se pudo reservar: ${r.reason}`);
  return r.appointmentId;
}

const row = async (id: number) => (await db.select().from(appointment).where(eq(appointment.id, id)))[0];


// Reservada y apuntada en Koibox; devuelve nuestro id y el de Koibox
async function bookedInKoibox(hhmm: string) {
  const id = await book(hhmm);
  const r = await pushAppointmentToKoibox(id, config, { apiFor, now: NOW });
  if (!r.ok) throw new Error("No se apuntó en Koibox");
  return { id, koiboxId: r.koiboxAppointmentId };
}
// Lo que haría recepción en Koibox
const cancelInKoibox = (koiboxId: number, estado: number = KOIBOX_STATUS.CANCELLED) =>
  api.updateAppointment(koiboxId, { estado });

describe("findKoiboxChanges · anuladas en Koibox", () => {
  it("sin aplicar, solo la encuentra; al aplicar la anula aquí sin tocar Koibox ni el dinero", async () => {
    const { id, koiboxId } = await bookedInKoibox("10:00");
    const other = await bookedInKoibox("12:00"); // sigue en pie en Koibox
    await cancelInKoibox(koiboxId);

    const dry = await findKoiboxChanges(config, { apiFor, now: NOW });
    expect(dry).toMatchObject({ checked: 2, failed: [] });
    expect(dry.cancelled.map((f) => [f.id, f.koiboxAppointmentId])).toEqual([[id, koiboxId]]);
    expect((await row(id)).status).toBe("booked"); // sin --apply no cambia nada

    const r = await findKoiboxChanges(config, { apiFor, now: NOW, apply: true });
    expect(r.cancelled.map((f) => f.id)).toEqual([id]);
    const cancelled = await row(id);
    expect(cancelled).toMatchObject({
      status: "cancelled",
      cancelledAt: NOW,
      cancelledBy: null,
      cancelReason: KOIBOX_CANCEL_REASON,
      cancelledInKoiboxAt: NOW,
      koiboxSyncedAt: NOW,
      koiboxAppointmentId: koiboxId,
    });
    expect((await row(other.id)).status).toBe("booked");
    // Nada que llevar a Koibox: allí ya está anulada
    expect((await findPendingKoiboxWork(NOW)).map((p) => p.id)).not.toContain(id);
    // Y la hora vuelve a estar libre: se puede reservar otra vez
    await expect(book("10:00", { name: "Otra", phone: "600999888" })).resolves.toBeGreaterThan(id);
  });

  it("también «anulada por el usuario» y «eliminada»", async () => {
    const a = await bookedInKoibox("10:00");
    const b = await bookedInKoibox("12:00");
    await cancelInKoibox(a.koiboxId, KOIBOX_STATUS.CANCELLED_BY_CLIENT);
    await cancelInKoibox(b.koiboxId, KOIBOX_STATUS.DELETED);
    const r = await findKoiboxChanges(config, { apiFor, now: NOW, apply: true });
    expect(r.cancelled.map((f) => f.id).sort()).toEqual([a.id, b.id].sort());
  });

  it("no toca una que se está cambiando de hora (se deja para la próxima vez)", async () => {
    const moving = await bookedInKoibox("10:00");
    await db.update(appointment).set({ koiboxPreviousId: 12345 }).where(eq(appointment.id, moving.id));
    await cancelInKoibox(moving.koiboxId);
    const r = await findKoiboxChanges(config, { apiFor, now: NOW, apply: true });
    expect(r).toMatchObject({ checked: 0, cancelled: [], moved: [] });
    expect((await row(moving.id)).status).toBe("booked");
  });

  it("una que ya terminó no se anula ni se mueve (solo se mira si vino)", async () => {
    const past = await bookedInKoibox("10:00");
    await cancelInKoibox(past.koiboxId);
    const later = new Date(`${MON}T11:30:00Z`); // la de las 10:00 terminó a las 11:00
    const r = await findKoiboxChanges(config, { apiFor, now: later, apply: true });
    expect(r).toMatchObject({ checked: 1, cancelled: [], moved: [], finished: [] });
    expect((await row(past.id)).status).toBe("booked");
    // Pasados dos días, ni se mira
    const muchLater = new Date("2026-11-05T12:00:00Z");
    expect(await findKoiboxChanges(config, { apiFor, now: muchLater, apply: true })).toMatchObject({ checked: 0 });
  });

  it("si no se puede leer una cuenta, lo cuenta y no cambia nada", async () => {
    const { id, koiboxId } = await bookedInKoibox("10:00");
    await cancelInKoibox(koiboxId);
    const down: KoiboxApiFor = () => ({
      ...api,
      listAppointments: async () => {
        throw new KoiboxError("network", "Koibox no responde");
      },
    });
    const r = await findKoiboxChanges(config, { apiFor: down, now: NOW, apply: true });
    expect(r).toMatchObject({ cancelled: [], failed: [{ account: "salon", message: "Koibox no responde" }] });
    expect((await row(id)).status).toBe("booked");
  });

  it("una cita ya cancelada aquí (por la web o el panel) no se vuelve a tocar", async () => {
    const { id, koiboxId } = await bookedInKoibox("10:00");
    await db.update(appointment).set({ status: "cancelled", cancelledAt: NOW }).where(eq(appointment.id, id));
    await cancelInKoibox(koiboxId);
    const r = await findKoiboxChanges(config, { apiFor, now: NOW, apply: true });
    expect(r.cancelled).toEqual([]);
    expect((await row(id)).cancelledInKoiboxAt).toBeNull();
  });
});

describe("findKoiboxChanges · cambiadas de hora en Koibox", () => {
  // Lo que haría recepción en Koibox: otra hora (y quizá otro día)
  const moveInKoibox = (koiboxId: number, start: string, end: string, fecha?: string) =>
    api.updateAppointment(koiboxId, { hora_inicio: start, hora_fin: end, ...(fecha ? { fecha } : {}) });

  it("la cambia aquí, avisa a la clienta y deja que salga el recordatorio de la hora nueva", async () => {
    const { id, koiboxId } = await bookedInKoibox("10:00");
    // Ya había salido el recordatorio de la hora vieja
    await db.insert(emailLog).values({ appointmentId: id, kind: "reminder", status: "sent", toEmail: "laura@example.com" });
    await moveInKoibox(koiboxId, "15:00:00", "16:00:00");

    const notified: number[] = [];
    const dry = await findKoiboxChanges(config, { apiFor, now: NOW, onMoved: async (x) => void notified.push(x) });
    expect(dry.moved.map((m) => [m.id, m.to.startsAt])).toEqual([[id, at("15:00")]]);
    expect((await row(id)).startsAt).toEqual(at("10:00")); // sin aplicar, nada
    expect(notified).toEqual([]);

    const r = await findKoiboxChanges(config, { apiFor, now: NOW, apply: true, onMoved: async (x) => void notified.push(x) });
    expect(r).toMatchObject({ cancelled: [], failed: [] });
    expect(await row(id)).toMatchObject({
      status: "booked",
      startsAt: at("15:00"),
      endsAt: at("16:00"),
      staffId: ids.lucia,
      rescheduledAt: NOW,
      movedInKoiboxAt: NOW,
      movedInKoiboxChange: "time",
      koiboxAppointmentId: koiboxId,
    });
    expect(notified).toEqual([id]);
    expect(await db.select().from(emailLog).where(eq(emailLog.appointmentId, id))).toEqual([]);
    // Repetir no hace nada
    expect((await findKoiboxChanges(config, { apiFor, now: NOW, apply: true })).moved).toEqual([]);
    // La hora vieja vuelve a estar libre aquí
    await expect(book("10:00", { name: "Otra", phone: "600999888" })).resolves.toBeGreaterThan(id);
  });

  it("movida a otro día fuera del tramo que se lee: la busca sola", async () => {
    const { id, koiboxId } = await bookedInKoibox("10:00");
    await moveInKoibox(koiboxId, "11:00:00", "12:00:00", "2026-11-09");
    const r = await findKoiboxChanges(config, { apiFor, now: NOW, apply: true });
    expect(r.moved.map((m) => m.id)).toEqual([id]);
    expect((await row(id)).startsAt).toEqual(new Date("2026-11-09T11:00:00Z"));
  });

  it("si la hora nueva choca aquí con otra cita, no cambia nada y lo cuenta", async () => {
    const a = await bookedInKoibox("10:00");
    await book("15:00", { name: "Otra", phone: "600999888" }); // solo aquí, en nuestra base
    await moveInKoibox(a.koiboxId, "15:00:00", "16:00:00");
    const r = await findKoiboxChanges(config, { apiFor, now: NOW, apply: true });
    expect(r.moved).toEqual([]);
    expect(r.failed).toMatchObject([{ account: "salon", id: a.id }]);
    expect((await row(a.id)).startsAt).toEqual(at("10:00"));
  });
});

describe("findKoiboxChanges · realizadas y «no vino» en Koibox", () => {
  it("«perdida» en Koibox: «no vino» aquí, sin correo y sin tocar el dinero", async () => {
    const { id, koiboxId } = await bookedInKoibox("10:00");
    await cancelInKoibox(koiboxId, KOIBOX_STATUS.NO_SHOW); // recepción la marca al acabar el día
    const later = new Date(`${MON}T19:00:00Z`);
    const notified: number[] = [];

    const dry = await findKoiboxChanges(config, { apiFor, now: later });
    expect(dry.finished).toMatchObject([{ id, status: "no_show" }]);
    expect((await row(id)).status).toBe("booked");

    const r = await findKoiboxChanges(config, { apiFor, now: later, apply: true, onMoved: async (x) => void notified.push(x) });
    expect(r).toMatchObject({ cancelled: [], moved: [], failed: [], finished: [{ id, status: "no_show" }] });
    expect(await row(id)).toMatchObject({ status: "no_show", statusFromKoiboxAt: later, koiboxSyncedAt: later });
    expect(notified).toEqual([]);
    // Repetir no hace nada
    expect((await findKoiboxChanges(config, { apiFor, now: later, apply: true })).finished).toEqual([]);
  });

  it("«realizada» en Koibox: realizada aquí", async () => {
    const { id, koiboxId } = await bookedInKoibox("10:00");
    await cancelInKoibox(koiboxId, KOIBOX_STATUS.COMPLETED);
    const r = await findKoiboxChanges(config, { apiFor, now: new Date(`${MON}T12:00:00Z`), apply: true });
    expect(r.finished).toMatchObject([{ id, status: "completed" }]);
    expect((await row(id)).status).toBe("completed");
  });
});

describe("checkKoiboxAppointment (botón «Comprobar en Koibox»)", () => {
  it("en pie en Koibox: no cambia nada", async () => {
    const { id } = await bookedInKoibox("10:00");
    expect(await checkKoiboxAppointment(id, config, { apiFor, now: NOW })).toEqual({ ok: true, change: null });
    expect((await row(id)).status).toBe("booked");
  });

  it("anulada en Koibox: la anula aquí", async () => {
    const { id, koiboxId } = await bookedInKoibox("10:00");
    await cancelInKoibox(koiboxId, KOIBOX_STATUS.CANCELLED_BY_CLIENT);
    expect(await checkKoiboxAppointment(id, config, { apiFor, now: NOW })).toEqual({ ok: true, change: "cancelled" });
    expect(await row(id)).toMatchObject({ status: "cancelled", cancelledInKoiboxAt: NOW });
  });

  it("borrada del todo en Koibox (ya no existe): también", async () => {
    const id = await book("10:00");
    await db.update(appointment).set({ koiboxAccount: "salon", koiboxAppointmentId: 99999 }).where(eq(appointment.id, id));
    expect(await checkKoiboxAppointment(id, config, { apiFor, now: NOW })).toEqual({ ok: true, change: "cancelled" });
    expect((await row(id)).status).toBe("cancelled");
  });

  it("cambiada de hora en Koibox: la cambia aquí y avisa", async () => {
    const { id, koiboxId } = await bookedInKoibox("10:00");
    await api.updateAppointment(koiboxId, { hora_inicio: "12:00:00", hora_fin: "13:00:00" });
    const notified: number[] = [];
    const r = await checkKoiboxAppointment(id, config, { apiFor, now: NOW, onMoved: async (x) => void notified.push(x) });
    expect(r).toEqual({ ok: true, change: "moved" });
    expect((await row(id)).startsAt).toEqual(at("12:00"));
    expect(notified).toEqual([id]);
  });

  it("ya pasada y marcada en Koibox como «perdida»: «no vino» aquí", async () => {
    const { id, koiboxId } = await bookedInKoibox("10:00");
    await cancelInKoibox(koiboxId, KOIBOX_STATUS.NO_SHOW);
    const later = new Date(`${MON}T12:00:00Z`);
    expect(await checkKoiboxAppointment(id, config, { apiFor, now: later })).toEqual({ ok: true, change: "no_show" });
    expect(await row(id)).toMatchObject({ status: "no_show", statusFromKoiboxAt: later });
  });

  it("sin enlazar, o ya no en pie: lo dice", async () => {
    const id = await book("10:00");
    expect(await checkKoiboxAppointment(id, config, { apiFor, now: NOW })).toEqual({ ok: false, reason: "not_linked" });
    const linked = await bookedInKoibox("12:00");
    await db.update(appointment).set({ status: "cancelled" }).where(eq(appointment.id, linked.id));
    expect(await checkKoiboxAppointment(linked.id, config, { apiFor, now: NOW })).toEqual({ ok: false, reason: "not_active" });
  });
});

describe("handleKoiboxWebhook (aviso de Koibox)", () => {
  it("siempre refresca la foto de la cuenta; una cita creada en Koibox no se toca", async () => {
    const refreshed: string[] = [];
    const created = await api.createAppointment({
      titulo: "Laminado", fecha: MON, hora_inicio: "16:00:00", hora_fin: "17:00:00",
      user: 11, cliente: 900, servicios: [501], estado: KOIBOX_STATUS.PENDING,
    });
    const r = await handleKoiboxWebhook("salon", created.id, config, { apiFor, now: NOW, refreshSnapshot: (a) => void refreshed.push(a) });
    expect(r).toEqual({ kind: "not_ours", koiboxAppointmentId: created.id });
    expect(refreshed).toEqual(["salon"]);
    expect(await handleKoiboxWebhook("salon", null, config, { apiFor, now: NOW, refreshSnapshot: () => {} })).toEqual({ kind: "ignored" });
  });

  it("si es nuestra y la cambiaron de hora, la cambia aquí y avisa", async () => {
    const { id, koiboxId } = await bookedInKoibox("10:00");
    await api.updateAppointment(koiboxId, { hora_inicio: "13:00:00", hora_fin: "14:00:00" });
    const notified: number[] = [];
    const r = await handleKoiboxWebhook("salon", koiboxId, config, {
      apiFor,
      now: NOW,
      refreshSnapshot: () => {},
      onMoved: async (x) => void notified.push(x),
    });
    expect(r).toEqual({ kind: "checked", appointmentId: id, result: { ok: true, change: "moved" } });
    expect((await row(id)).startsAt).toEqual(at("13:00"));
    expect(notified).toEqual([id]);
  });

  it("si es nuestra y la anularon, la anula aquí", async () => {
    const { id, koiboxId } = await bookedInKoibox("10:00");
    await cancelInKoibox(koiboxId);
    const r = await handleKoiboxWebhook("salon", koiboxId, config, { apiFor, now: NOW, refreshSnapshot: () => {} });
    expect(r).toMatchObject({ kind: "checked", result: { ok: true, change: "cancelled" } });
    expect((await row(id)).status).toBe("cancelled");
  });
});
