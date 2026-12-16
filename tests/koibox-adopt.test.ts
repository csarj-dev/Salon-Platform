import "./test-env"; // tiene que ser el primer import
import { describe, it, expect, beforeAll, beforeEach, afterAll } from "vitest";
import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { db, pgClient } from "../db";
import {
  appointment, client, koiboxServiceMap, location, locationService, schedule,
  service, staff, staffService, timeOff,
} from "../db/schema";
import { createAppointment, type BookingOptions } from "../lib/booking";
import { createKoiboxClient, type KoiboxApi } from "../lib/koibox/client";
import { createFakeKoibox, type FakeKoibox } from "../lib/koibox/fake";
import { RateLimiter } from "../lib/koibox/limits";
import { KOIBOX_STATUS } from "../lib/koibox/statuses";
import { type KoiboxApiFor } from "../lib/koibox-sync";
import { findKoiboxChanges } from "../lib/koibox-changes";
import { adoptKoiboxAppointment, linkedKoiboxIds } from "../lib/koibox-adopt";
import { salonConfigSchema } from "../lib/salon-config";

// «Gestionar desde la app»: traer a la app una cita creada en Koibox (lib/koibox-adopt.ts).
// Mismo montaje que tests/koibox-sync.test.ts, con una cuenta que trabaja en un solo local.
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
        locations: ["koibox-adopt-test"],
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
  const [loc] = await db.insert(location).values({ name: "Koibox adopt test", slug: "koibox-adopt-test" }).returning();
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
      users: [
        { id: 11, name: "Lucía", from: "09:00", to: "20:00" },
        { id: 12, name: "Sin enlazar", from: "09:00", to: "20:00" }, // usuaria de Koibox sin profesional aquí
      ],
      services: [
        { id: 501, name: "Laminado", duration: "01:00:00", userIds: [11] },
        { id: 502, name: "Lifting", duration: "01:00:00", userIds: [11] },
        { id: 503, name: "Microblading", duration: "01:00:00", userIds: [11, 12] }, // sin enlazar aquí
      ],
      // Clienta que ya existe en Koibox, con el móvil escrito con espacios por recepción
      clients: [
        { id: 900, nombre: "Marta", movil: "611 222 333", email: "marta@example.com" },
        { id: 901, nombre: "Sin", apellido1: "Móvil" }, // en Koibox, sin teléfono
      ],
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



// Lo que haría recepción en Koibox: crear la cita allí (con Marta, Lucía y el laminado por defecto)
const inKoiboxNew = (over: Partial<{ hora_inicio: string; hora_fin: string; user: number; cliente: number; servicios: number[] }> = {}) =>
  api.createAppointment({
    titulo: "Laminado",
    fecha: MON,
    hora_inicio: "12:00:00",
    hora_fin: "13:00:00",
    user: 11,
    cliente: 900,
    servicios: [501],
    estado: KOIBOX_STATUS.PENDING,
    ...over,
  });
const adopt = (koiboxAppointmentId: number, phone?: string) =>
  adoptKoiboxAppointment({ account: "salon", koiboxAppointmentId, phone }, config, { apiFor, now: NOW });

describe("adoptKoiboxAppointment", () => {
  it("la trae enlazada a la de Koibox, con su clienta, sin crear nada en Koibox", async () => {
    const k = await inKoiboxNew();
    const before = fake.center("salon").appointments.length;
    const r = await adopt(k.id);
    expect(r).toMatchObject({ ok: true, already: false });
    if (!r.ok) return;
    expect(await row(r.appointmentId)).toMatchObject({
      status: "booked",
      source: "koibox",
      startsAt: at("12:00"),
      endsAt: at("13:00"),
      staffId: ids.lucia,
      locationId: ids.loc,
      serviceId: ids.laminado,
      priceAppliedCents: 4500,
      depositCents: null,
      clientName: "Marta",
      clientEmail: "marta@example.com",
      koiboxAccount: "salon",
      koiboxAppointmentId: k.id,
      koiboxSyncedAt: NOW,
    });
    // El móvil se guarda en el formato único (lib/phone.ts)
    const [c] = await db.select().from(client).where(eq(client.phone, "+34611222333"));
    expect(c).toMatchObject({ name: "Marta" });
    expect(fake.center("salon").appointments.length).toBe(before); // nada nuevo en Koibox
    expect(await linkedKoiboxIds("salon", [k.id, 99999])).toEqual(new Set([k.id]));
  });

  it("repetirla no la duplica", async () => {
    const k = await inKoiboxNew();
    const first = await adopt(k.id);
    const again = await adopt(k.id);
    expect(again).toEqual({ ok: true, appointmentId: first.ok ? first.appointmentId : -1, already: true });
    expect(await db.select().from(appointment).where(eq(appointment.koiboxAppointmentId, k.id))).toHaveLength(1);
  });

  it("reutiliza a la clienta si ya existe con ese teléfono", async () => {
    await book("10:00", { name: "Marta Ruiz", phone: "611222333", email: "marta@example.com" });
    const k = await inKoiboxNew();
    await adopt(k.id);
    // Una sola clienta, y de paso con el móvil normalizado
    expect((await db.select().from(client)).map((c) => c.phone)).toEqual(["+34611222333"]);
  });

  it("con el prefijo del salón, el mismo móvil escrito distinto es la misma clienta", async () => {
    const withCc = { ...bookingOpts, phoneCountryCode: "34" };
    const web = (hhmm: string, phone: string) =>
      createAppointment(
        {
          locationId: ids.loc, serviceId: ids.laminado, staffId: ids.lucia, startsAt: at(hhmm), source: "phone",
          client: { name: "Marta Ruiz", phone },
        },
        withCc,
        NOW,
      );
    expect(await web("10:00", "611 222 333")).toMatchObject({ ok: true });
    expect(await web("12:00", "0034611222333")).toMatchObject({ ok: true });
    expect((await db.select().from(client)).map((c) => c.phone)).toEqual(["+34611222333"]);
  });

  it("reutiliza a la clienta aunque aquí tenga el móvil con prefijo (+34…)", async () => {
    await book("10:00", { name: "Marta Ruiz", phone: "+34611222333", email: "marta@example.com" });
    const k = await inKoiboxNew();
    const r = await adopt(k.id);
    if (!r.ok) throw new Error("no se trajo");
    const clients = await db.select().from(client);
    expect(clients.map((c) => c.phone)).toEqual(["+34611222333"]);
    expect((await row(r.appointmentId)).clientId).toBe(clients[0].id);
  });

  it("sin móvil en Koibox: lo pide; con el que escribe recepción, sí", async () => {
    const k = await inKoiboxNew({ cliente: 901 });
    expect(await adopt(k.id)).toEqual({ ok: false, reason: "phone_needed" });
    const r = await adopt(k.id, "622 333 444");
    expect(r).toMatchObject({ ok: true });
    if (r.ok) expect((await row(r.appointmentId)).clientName).toBe("Sin Móvil");
  });

  it("profesional o servicio sin enlazar: dice cuál y no crea nada", async () => {
    const other = await inKoiboxNew({ user: 12, hora_inicio: "15:00:00", hora_fin: "16:00:00" });
    expect(await adopt(other.id)).toEqual({ ok: false, reason: "staff_unlinked" });
    const micro = await inKoiboxNew({ servicios: [503] });
    expect(await adopt(micro.id)).toMatchObject({ ok: false, reason: "service_unlinked", serviceNames: ["Microblading"] });
    expect(await db.select().from(appointment)).toEqual([]);
  });

  it("anulada en Koibox, o que ya no existe: no se trae", async () => {
    const k = await inKoiboxNew();
    await api.updateAppointment(k.id, { estado: KOIBOX_STATUS.CANCELLED });
    expect(await adopt(k.id)).toEqual({ ok: false, reason: "gone" });
    expect(await adopt(99999)).toEqual({ ok: false, reason: "not_found" });
  });

  it("si aquí ya hay otra cita a esa hora con esa profesional: no la crea", async () => {
    await book("12:00", { name: "Otra", phone: "600999888" }); // solo aquí
    const k = await inKoiboxNew();
    expect(await adopt(k.id)).toEqual({ ok: false, reason: "slot_taken" });
  });

  it("después, si la cambian de hora en Koibox, la lectura de cambios la cambia aquí", async () => {
    const k = await inKoiboxNew();
    const r = await adopt(k.id);
    if (!r.ok) throw new Error("no se trajo");
    await api.updateAppointment(k.id, { hora_inicio: "16:00:00", hora_fin: "17:00:00" });
    const c = await findKoiboxChanges(config, { apiFor, now: NOW, apply: true });
    expect(c.moved.map((m) => m.id)).toEqual([r.appointmentId]);
    expect((await row(r.appointmentId)).startsAt).toEqual(at("16:00"));
  });
});
