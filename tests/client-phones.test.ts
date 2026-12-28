import "./test-env"; // tiene que ser el primer import
import { describe, it, expect, beforeAll, beforeEach, afterAll } from "vitest";
import { asc } from "drizzle-orm";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { db, pgClient } from "../db";
import {
  appointment, client, location, locationService, schedule, service, staff, staffService, timeOff,
} from "../db/schema";
import { applyClientPhones, loadClientPhones, planClientPhones } from "../lib/client-phones";

let ids: { loc: number; svc: number; ana: number };

// Otros tests dejan filas: primero lo que apunta a profesionales, servicios y locales
async function wipe() {
  await db.delete(appointment);
  await db.delete(timeOff);
  await db.delete(schedule);
  await db.delete(locationService);
  await db.delete(staffService);
  await db.delete(client);
  await db.delete(staff);
  await db.delete(service);
  await db.delete(location);
}

async function apptFor(clientId: number, hour: number) {
  const startsAt = new Date(Date.UTC(2026, 10, 2, hour));
  await db.insert(appointment).values({
    clientId, clientName: "x", staffId: ids.ana, locationId: ids.loc, serviceId: ids.svc,
    startsAt, endsAt: new Date(startsAt.getTime() + 3_600_000), status: "booked", priceAppliedCents: 1000, source: "phone",
  });
}

beforeAll(async () => {
  await migrate(db, { migrationsFolder: "./drizzle" });
  await wipe();
  const [loc] = await db.insert(location).values({ name: "Local", slug: "local-phones" }).returning();
  const [svc] = await db.insert(service).values({ name: "Laminado", durationMin: 60, priceCents: 1000 }).returning();
  const [ana] = await db.insert(staff).values({ name: "Ana" }).returning();
  ids = { loc: loc.id, svc: svc.id, ana: ana.id };
});

beforeEach(async () => {
  await db.delete(appointment);
  await db.delete(client);
});

afterAll(async () => {
  await wipe();
  await pgClient.end();
});

describe("applyClientPhones", () => {
  it("normaliza y junta a las repetidas, con sus citas", async () => {
    const [a, b, c] = await db
      .insert(client)
      .values([
        { name: "Marta", phone: "641983016", email: "marta@example.com", consentAt: new Date("2026-10-01T00:00:00Z") },
        { name: "Marta R.", phone: "+34641983016", email: null },
        { name: "Laura", phone: "600 111 222", email: "laura@example.com" },
      ])
      .returning();
    await apptFor(a.id, 10);
    await apptFor(b.id, 12);

    await applyClientPhones(planClientPhones(await loadClientPhones(), "34"));

    const rows = await db.select().from(client).orderBy(asc(client.id));
    expect(rows.map((r) => [r.id, r.phone])).toEqual([
      [b.id, "+34641983016"],
      [c.id, "+34600111222"],
    ]);
    // Se queda la que ya estaba bien (b), con el email y el consentimiento de la otra
    expect(rows[0].email).toBe("marta@example.com");
    expect(rows[0].consentAt?.toISOString()).toBe("2026-10-01T00:00:00.000Z");
    const appts = await db.select({ clientId: appointment.clientId }).from(appointment);
    expect(appts.map((x) => x.clientId)).toEqual([b.id, b.id]);
  });
});
