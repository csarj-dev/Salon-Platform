import "./test-env"; // tiene que ser el primer import
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { db, pgClient } from "../db";
import {
  appointment, client, depositCredit, location, locationService, schedule, service, staff, staffService, timeOff,
} from "../db/schema";
import { buildExport } from "../lib/export-data";
import { salonConfigSchema } from "../lib/salon-config";

const NOW = new Date("2026-12-01T10:00:00Z");
const config = salonConfigSchema.parse({
  name: "Salón de prueba",
  timezone: "Atlantic/Canary",
  locales: ["es"],
  defaultLocale: "es",
  contact: { whatsapp: "34600000000" },
  payments: { defaultCollector: "salon", collectors: { salon: { label: "Salón" } } },
  booking: {},
});

// Otros tests dejan filas: primero lo que apunta a profesionales, servicios y locales
async function wipe() {
  await db.delete(depositCredit);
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

beforeAll(async () => {
  await migrate(db, { migrationsFolder: "./drizzle" });
  await wipe();
}, 30_000);

afterAll(async () => {
  await wipe();
  await pgClient.end();
});

describe("buildExport", () => {
  it("clientas, citas y solo los depósitos guardados que siguen pendientes", async () => {
    const [loc] = await db.insert(location).values({ name: "Studio", slug: "studio-export" }).returning();
    const [svc] = await db.insert(service).values({ name: "Laminado", durationMin: 60, priceCents: 4500 }).returning();
    const [ana] = await db.insert(staff).values({ name: "Ana" }).returning();
    const [laura] = await db
      .insert(client)
      .values({ name: "Laura; la de Adeje", phone: "+34600111222", email: "laura@example.com" })
      .returning();
    const startsAt = new Date("2026-11-10T10:00:00Z");
    const [appt] = await db
      .insert(appointment)
      .values({
        clientId: laura.id, clientName: "Laura", staffId: ana.id, locationId: loc.id, serviceId: svc.id,
        startsAt, endsAt: new Date(startsAt.getTime() + 3_600_000), status: "cancelled", source: "web",
        priceAppliedCents: 4500, depositCents: 1500, cancelledAt: new Date("2026-11-08T09:00:00Z"),
      })
      .returning();
    const base = { clientId: laura.id, sourceAppointmentId: appt.id, amountCents: 1500, collector: "salon", createdAt: new Date("2026-11-08T09:00:00Z") };
    await db.insert(depositCredit).values([
      { ...base, expiresAt: new Date("2027-05-08T09:00:00Z") }, // pendiente
      { ...base, expiresAt: new Date("2026-11-30T09:00:00Z") }, // caducado
      { ...base, expiresAt: new Date("2027-05-08T09:00:00Z"), usedAt: new Date("2026-11-20T09:00:00Z") }, // usado
    ]);

    const files = await buildExport(config, NOW);
    expect(files.map((f) => [f.name, f.rows])).toEqual([
      ["clientas.csv", 1],
      ["citas.csv", 1],
      ["depositos-guardados-pendientes.csv", 1],
    ]);
    const [clientes, citas, depositos] = files.map((f) => f.content);
    expect(clientes).toContain(`${laura.id};"Laura; la de Adeje";600 111 222;laura@example.com;`);
    expect(citas).toContain(";2026-11-10 10:00;2026-11-10 11:00;Anulada;Web;Ana;Studio;");
    expect(citas).toContain(";45,00;15,00;");
    expect(depositos).toContain(";600 111 222;15,00;;");
    expect(depositos).toContain(";Salón;Anuló a tiempo;");
  });
});
