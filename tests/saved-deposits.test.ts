import "./test-env"; // tiene que ser el primer import
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { inArray } from "drizzle-orm";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { db, pgClient } from "../db";
import {
  appointment, client, depositCredit, location, service, serviceCategory, serviceCategoryTranslation, staff,
} from "../db/schema";
import { countAvailableDeposits, listSavedDeposits, savedDepositSummary } from "../lib/saved-deposits";

const NOW = new Date("2026-12-28T10:00:00Z");
const day = (n: number) => new Date(NOW.getTime() + n * 86_400_000);
let cats: number[] = [];
let lucia: number;
let source: number;

async function wipe() {
  await db.delete(appointment);
  await db.delete(client);
  await db.delete(staff);
  await db.delete(service);
  await db.delete(location);
}

beforeAll(async () => {
  await migrate(db, { migrationsFolder: "./drizzle" });
  await wipe();
  const [cejas] = await db.insert(serviceCategory).values({ name: "Cejas (test saved)" }).returning();
  cats = [cejas.id];
  await db.insert(serviceCategoryTranslation).values({ categoryId: cejas.id, locale: "en", name: "Brows" });
  const [loc] = await db.insert(location).values({ name: "Local" }).returning();
  const [suelto] = await db.insert(service).values({ name: "Suelto", durationMin: 30, priceCents: 2000 }).returning();
  const [ana] = await db.insert(staff).values({ name: "Ana" }).returning();
  const [a, b] = await db
    .insert(client)
    .values([{ name: "Lucía Pérez", phone: "+34611222333" }, { name: "Beatriz Cano", phone: "+34633444555" }])
    .returning();
  lucia = a.id;
  const appt = async (c: typeof a, hour: number, status: "cancelled" | "booked") =>
    (
      await db
        .insert(appointment)
        .values({
          clientId: c.id, clientName: c.name, serviceId: suelto.id, staffId: ana.id, locationId: loc.id,
          startsAt: new Date(day(1).getTime() + hour * 3_600_000), endsAt: new Date(day(1).getTime() + (hour + 1) * 3_600_000),
          status, priceAppliedCents: 2000, source: "web",
        })
        .returning()
    )[0].id;
  source = await appt(a, 0, "cancelled");
  const other = await appt(b, 0, "cancelled");
  const target = await appt(a, 3, "booked");
  const base = { clientId: a.id, sourceAppointmentId: source, amountCents: 1500, categoryId: cejas.id, collector: "salon", createdAt: day(-170) };
  await db.insert(depositCredit).values([
    { ...base, expiresAt: day(90) },
    { ...base, expiresAt: day(10), amountCents: 2000, collector: "luz" },
    { ...base, clientId: b.id, sourceAppointmentId: other, expiresAt: day(40), amountCents: 500, categoryId: null, serviceId: suelto.id },
    { ...base, expiresAt: day(60), usedAt: day(-2), usedAppointmentId: target },
    // Se usó y luego pasó su plazo: sigue siendo «usado», no «caducado»
    { ...base, expiresAt: day(-5), usedAt: day(-20), usedAppointmentId: null },
    { ...base, expiresAt: day(-1) },
  ]);
}, 30_000);

afterAll(async () => {
  await wipe();
  await db.delete(serviceCategory).where(inArray(serviceCategory.id, cats));
  await pgClient.end();
});

const list = (state: "available" | "used" | "expired", extra = {}) =>
  listSavedDeposits(state, { locale: "es", now: NOW, ...extra });

describe("depósitos guardados en el panel", () => {
  it("disponibles: primero el que antes caduca, con para qué valen", async () => {
    const rows = await list("available");
    expect(rows.map((r) => [r.amountCents, r.validFor])).toEqual([
      [2000, "Cejas (test saved)"],
      [500, "Suelto"],
      [1500, "Cejas (test saved)"],
    ]);
    expect(rows[0]).toMatchObject({ clientId: lucia, clientName: "Lucía Pérez", sourceAppointmentId: source });
    expect((await list("available", { locale: "en" }))[0].validFor).toBe("Brows");
  });

  it("usados y caducados, sin mezclarse", async () => {
    expect((await list("used")).map((r) => r.usedAt)).toEqual([day(-2), day(-20)]);
    expect((await list("expired")).map((r) => r.expiresAt)).toEqual([day(-1)]);
  });

  it("busca por nombre sin tildes o por teléfono, y filtra por cobrador y clienta", async () => {
    expect(await list("available", { search: "lucia" })).toHaveLength(2);
    expect(await list("available", { search: "633 444" })).toHaveLength(1);
    expect(await list("available", { search: "nadie" })).toHaveLength(0);
    expect(await list("available", { collector: "luz" })).toHaveLength(1);
    expect(await list("available", { clientId: lucia })).toHaveLength(2);
  });

  it("el resumen cuadra con las listas", async () => {
    expect(await savedDepositSummary(NOW, day(30))).toEqual({
      counts: { available: 3, used: 2, expired: 1 },
      availableCents: 4000,
      soon: { count: 1, cents: 2000 },
      byCollector: [{ collector: "luz", cents: 2000 }, { collector: "salon", cents: 2000 }],
    });
    expect(await countAvailableDeposits(NOW)).toBe(3);
  });
});
