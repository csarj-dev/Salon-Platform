import "./test-env"; // tiene que ser el primer import
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { db, pgClient } from "../db";
import {
  appointment, client, location, locationService, schedule, service, staff, staffService, timeOff,
} from "../db/schema";
import { loadAgendaColumns, loadAgendaWeek } from "../lib/agenda-db";
import { eq } from "drizzle-orm";
import type { KoiboxSnapshot } from "../lib/koibox/schedule";

const ZONE = "Atlantic/Canary"; // en noviembre, igual que UTC
const MONDAY = "2026-11-16";

let loc1: number;
let loc2: number;
let ana: number;
let bea: number;
let carla: number;

const names = (cols: { staffName: string }[]) => cols.map((c) => c.staffName);

beforeAll(async () => {
  await migrate(db, { migrationsFolder: "./drizzle" });
  // Como en los demás tests de base de datos: cada archivo empieza de cero
  await db.delete(appointment);
  await db.delete(timeOff);
  await db.delete(schedule);
  await db.delete(locationService);
  await db.delete(staffService);
  await db.delete(client);
  await db.delete(staff);
  await db.delete(service);
  await db.delete(location);

    const [l1, l2] = await db
    .insert(location)
    .values([{ name: "Local uno", slug: "local-uno" }, { name: "Local dos" }])
    .returning();
  const [a, b, c] = await db
    .insert(staff)
    .values([{ name: "Ana" }, { name: "Bea" }, { name: "Carla" }])
    .returning();
  loc1 = l1.id;
  loc2 = l2.id;
  ana = a.id;
  bea = b.id;
  carla = c.id;

  await db.insert(schedule).values([
    // Ana: lunes en el local uno con turno partido; miércoles en el local dos
    { staffId: ana, locationId: loc1, weekday: 1, startTime: "16:00", endTime: "20:00" },
    { staffId: ana, locationId: loc1, weekday: 1, startTime: "09:30", endTime: "14:00" },
    { staffId: ana, locationId: loc2, weekday: 3, startTime: "10:00", endTime: "18:00" },
    // Bea: solo martes en el local uno
    { staffId: bea, locationId: loc1, weekday: 2, startTime: "10:00", endTime: "18:00" },
    // Carla: sin horario
  ]);

  await db.insert(timeOff).values([
    // Ana sale una hora el lunes
    { staffId: ana, startsAt: new Date("2026-11-16T10:00:00Z"), endsAt: new Date("2026-11-16T11:00:00Z") },
    // Bea de vacaciones del domingo al martes: el lunes se recorta al día
    { staffId: bea, startsAt: new Date("2026-11-15T00:00:00Z"), endsAt: new Date("2026-11-18T00:00:00Z") },
  ]);
}, 30_000);

afterAll(async () => {
  await pgClient.end();
});

describe("loadAgendaColumns", () => {
  it("por defecto, solo quien trabaja ese día, con sus turnos en orden y su local", async () => {
    const cols = await loadAgendaColumns({ date: MONDAY, zone: ZONE });
    expect(names(cols)).toEqual(["Ana"]);
    const [col] = cols;
    expect(col.working).toBe(true);
    expect(col.shifts.map((s) => [s.start.toISOString(), s.end.toISOString(), s.locationName])).toEqual([
      ["2026-11-16T09:30:00.000Z", "2026-11-16T14:00:00.000Z", "Local uno"],
      ["2026-11-16T16:00:00.000Z", "2026-11-16T20:00:00.000Z", "Local uno"],
    ]);
    expect(col.timeOff.map((t) => [t.start.toISOString(), t.end.toISOString()])).toEqual([
      ["2026-11-16T10:00:00.000Z", "2026-11-16T11:00:00.000Z"],
    ]);
  });

  it("quien tiene citas ese día sale siempre, aunque no trabaje", async () => {
    const cols = await loadAgendaColumns({ date: MONDAY, zone: ZONE, withAppointments: [carla] });
    expect(names(cols)).toEqual(["Ana", "Carla"]);
    expect(cols[1]).toMatchObject({ working: false, shifts: [] });
  });

  it("con «Todas» y un local: también las de ese local que no trabajan ese día", async () => {
    const cols = await loadAgendaColumns({ date: MONDAY, zone: ZONE, locationId: loc1, all: true });
    expect(names(cols)).toEqual(["Ana", "Bea"]);
    // Las vacaciones de Bea, recortadas al lunes
    expect(cols[1].timeOff.map((t) => [t.start.toISOString(), t.end.toISOString()])).toEqual([
      ["2026-11-16T00:00:00.000Z", "2026-11-17T00:00:00.000Z"],
    ]);
  });

  it("con «Todas» sin local: todas las activas", async () => {
    const cols = await loadAgendaColumns({ date: MONDAY, zone: ZONE, all: true });
    expect(names(cols)).toEqual(["Ana", "Bea", "Carla"]);
  });

  it("con un local donde nadie trabaja ese día, ninguna columna", async () => {
    expect(await loadAgendaColumns({ date: MONDAY, zone: ZONE, locationId: loc2 })).toEqual([]);
  });

  it("una profesional desactivada con citas sale, pero sin turnos", async () => {
    await db.update(staff).set({ active: false }).where(eq(staff.id, ana));
    try {
      expect(names(await loadAgendaColumns({ date: MONDAY, zone: ZONE }))).toEqual([]);
      const cols = await loadAgendaColumns({ date: MONDAY, zone: ZONE, withAppointments: [ana] });
      expect(cols).toHaveLength(1);
      expect(cols[0]).toMatchObject({ staffName: "Ana", working: false, shifts: [] });
    } finally {
      await db.update(staff).set({ active: true }).where(eq(staff.id, ana));
    }
  });
});

describe("loadAgendaColumns en modo Koibox", () => {
  const accounts = {
    salon: { label: "Cuenta del salón", keyEnv: "KOIBOX_KEY_SALON", locations: ["local-uno"] },
  };
  const day = (hora_inicio: string, hora_fin: string) => ({ hora_inicio, hora_fin });
  // Koibox dice que la usuaria 101 trabaja los lunes de 9 a 20, con un bloqueo de 13 a 14
  const snapshot: KoiboxSnapshot = {
    schedules: [
      {
        id: 1, user: 101, centro: 1, week: null, year: null,
        lunes: day("09:00:00", "20:00:00"),
        martes: null, miercoles: null, jueves: null, viernes: null, sabado: null, domingo: null,
      },
    ],
    appointments: [],
    blocks: [{ userId: 101, date: MONDAY, start: "13:00:00", end: "14:00:00", recurrence: "none" }],
  };

  const linkAna = (account: string | null, userId: number | null) =>
    db.update(staff).set({ koiboxAccount: account, koiboxUserId: userId }).where(eq(staff.id, ana));

  it("los turnos y bloqueos salen de Koibox, no de nuestra base (como la web)", async () => {
    await linkAna("salon", 101);
    try {
      const cols = await loadAgendaColumns({ date: MONDAY, zone: ZONE, koibox: { accounts, snapshots: { salon: snapshot } } });
      const anaCol = cols.find((c) => c.staffName === "Ana")!;
      expect(anaCol.source).toBe("koibox");
      // En nuestra base Ana tiene 9:30-14 y 16-20; en Koibox, 9-20
      expect(anaCol.shifts.map((s) => [s.start.toISOString(), s.end.toISOString(), s.locationName])).toEqual([
        ["2026-11-16T09:00:00.000Z", "2026-11-16T20:00:00.000Z", "Local uno"],
      ]);
      expect(anaCol.blocks.map((b) => [b.start.toISOString(), b.end.toISOString()])).toEqual([
        ["2026-11-16T13:00:00.000Z", "2026-11-16T14:00:00.000Z"],
      ]);
      // Su cuenta solo trabaja en el local uno: en el local dos no sale
      const inLoc2 = await loadAgendaColumns({
        date: MONDAY, zone: ZONE, locationId: loc2, koibox: { accounts, snapshots: { salon: snapshot } },
      });
      expect(names(inLoc2)).toEqual([]);
    } finally {
      await linkAna(null, null);
    }
  });

  it("si su cuenta no respondió, usa nuestro horario", async () => {
    await linkAna("salon", 101);
    try {
      const cols = await loadAgendaColumns({ date: MONDAY, zone: ZONE, koibox: { accounts, snapshots: {} } });
      const anaCol = cols.find((c) => c.staffName === "Ana")!;
      expect(anaCol.source).toBe("local");
      expect(anaCol.shifts).toHaveLength(2);
    } finally {
      await linkAna(null, null);
    }
  });

  it("sin enlazar: nuestro horario y la marca de «sin enlazar»", async () => {
    const cols = await loadAgendaColumns({ date: MONDAY, zone: ZONE, koibox: { accounts, snapshots: { salon: snapshot } } });
    expect(cols.find((c) => c.staffName === "Ana")).toMatchObject({ source: "local", unlinked: true });
  });

  it("trae su cuenta y lo que tiene ocupado en Koibox, sin repetir los bloqueos", async () => {
    await linkAna("salon", 101);
    try {
      const withAppt: KoiboxSnapshot = {
        ...snapshot,
        appointments: [
          { userId: 101, date: MONDAY, start: "10:00:00", end: "11:00:00", id: 4001, title: "Laminado", client: "Marta" },
          // Una foto guardada antes en la caché, sin id: ocupa, pero no se pinta como cita de Koibox
          { userId: 101, date: MONDAY, start: "12:00:00", end: "12:30:00" },
        ],
      };
      const cols = await loadAgendaColumns({ date: MONDAY, zone: ZONE, koibox: { accounts, snapshots: { salon: withAppt } } });
      const anaCol = cols.find((c) => c.staffName === "Ana")!;
      expect(anaCol.koiboxAccount).toBe("salon");
      expect(anaCol.koiboxBusy.map((b) => [b.start.toISOString(), b.end.toISOString()])).toEqual([
        ["2026-11-16T10:00:00.000Z", "2026-11-16T11:00:00.000Z"],
        ["2026-11-16T12:00:00.000Z", "2026-11-16T12:30:00.000Z"],
      ]);
      // Sus citas de Koibox, con lo que hace falta para pintarlas en la agenda
      expect(anaCol.koiboxAppointments).toEqual([
        {
          id: 4001,
          title: "Laminado",
          client: "Marta",
          start: new Date("2026-11-16T10:00:00.000Z"),
          end: new Date("2026-11-16T11:00:00.000Z"),
        },
      ]);
    } finally {
      await linkAna(null, null);
    }
  });
});

describe("loadAgendaWeek", () => {
  const WEEK = { from: "2026-11-16", to: "2026-11-22", zone: ZONE };

  it("una fila por profesional que trabaja algún día, con siete casillas", async () => {
    const week = await loadAgendaWeek(WEEK);
    expect(week.dates).toHaveLength(7);
    expect(week.rows.map((r) => r.staffName)).toEqual(["Ana", "Bea"]);
    const ana = week.rows[0];
    // Lunes trabaja (local uno), martes no, miércoles sí (local dos)
    expect(ana.days.map((d) => d?.working ?? null)).toEqual([true, false, true, false, false, false, false]);
  });

  it("con «Todas», también quien no trabaja ningún día", async () => {
    const week = await loadAgendaWeek({ ...WEEK, all: true });
    expect(week.rows.map((r) => r.staffName)).toEqual(["Ana", "Bea", "Carla"]);
  });

  it("quien tiene citas esa semana sale aunque no trabaje", async () => {
    const week = await loadAgendaWeek({ ...WEEK, withAppointments: [carla] });
    expect(week.rows.map((r) => r.staffName)).toEqual(["Ana", "Bea", "Carla"]);
  });

  it("con un local: las casillas de otro local quedan sin turno", async () => {
    const week = await loadAgendaWeek({ ...WEEK, locationId: loc1 });
    const ana = week.rows.find((r) => r.staffName === "Ana")!;
    expect(ana.days[0]?.working).toBe(true); // lunes, local uno
    expect(ana.days[2]?.working).toBe(false); // miércoles es en el local dos
  });
});