import { describe, expect, it } from "vitest";
import { koiboxMoveFor, koiboxMoveKind } from "./changes";

const ZONE = "Atlantic/Canary";
// Nuestra cita: lunes 2-nov de 10:00 a 11:00 con la profesional 5 (en Canarias, UTC+0 en noviembre)
const row = { startsAt: new Date("2026-11-02T10:00:00Z"), endsAt: new Date("2026-11-02T11:00:00Z"), staffId: 5 };
const inKoibox = (patch: Partial<{ fecha: string; hora_inicio: string; hora_fin: string | null; user: number }> = {}) => ({
  fecha: "2026-11-02",
  hora_inicio: "10:00:00",
  hora_fin: "11:00:00",
  user: 101,
  ...patch,
});
// Usuaria 101 de Koibox = nuestra 5; la 102 = nuestra 6; la 999 no está enlazada
const staffFor = (u: number) => ({ 101: 5, 102: 6 })[u] ?? null;

describe("koiboxMoveFor", () => {
  it("igual que aquí: nada que cambiar", () => {
    expect(koiboxMoveFor(row, inKoibox(), ZONE, staffFor)).toBeNull();
  });

  it("otra hora u otro día: la hora nueva (hora local del salón)", () => {
    expect(koiboxMoveFor(row, inKoibox({ hora_inicio: "12:30:00", hora_fin: "13:30:00" }), ZONE, staffFor)).toEqual({
      startsAt: new Date("2026-11-02T12:30:00Z"),
      endsAt: new Date("2026-11-02T13:30:00Z"),
      staffId: 5,
    });
    expect(koiboxMoveFor(row, inKoibox({ fecha: "2026-11-04" }), ZONE, staffFor)?.startsAt).toEqual(
      new Date("2026-11-04T10:00:00Z"),
    );
  });

  it("otra profesional enlazada: cambia también; sin enlazar, se queda la de aquí", () => {
    expect(koiboxMoveFor(row, inKoibox({ user: 102 }), ZONE, staffFor)).toMatchObject({ staffId: 6 });
    expect(koiboxMoveFor(row, inKoibox({ user: 999 }), ZONE, staffFor)).toBeNull();
  });

  it("sin hora de fin en Koibox: conserva la duración de aquí", () => {
    expect(koiboxMoveFor(row, inKoibox({ hora_inicio: "16:00:00", hora_fin: null }), ZONE, staffFor)).toEqual({
      startsAt: new Date("2026-11-02T16:00:00Z"),
      endsAt: new Date("2026-11-02T17:00:00Z"),
      staffId: 5,
    });
  });

  it("horas imposibles: no se toca", () => {
    expect(koiboxMoveFor(row, inKoibox({ hora_inicio: "12:00:00", hora_fin: "11:00:00" }), ZONE, staffFor)).toBeNull();
  });
});

describe("koiboxMoveKind", () => {
  const at = (hhmm: string) => new Date(`2026-11-02T${hhmm}:00Z`);
  it("solo la hora (o la duración), solo la profesional, o las dos cosas", () => {
    expect(koiboxMoveKind(row, { startsAt: at("12:00"), endsAt: at("13:00"), staffId: 5 })).toBe("time");
    expect(koiboxMoveKind(row, { startsAt: at("10:00"), endsAt: at("11:30"), staffId: 5 })).toBe("time");
    expect(koiboxMoveKind(row, { startsAt: at("10:00"), endsAt: at("11:00"), staffId: 6 })).toBe("staff");
    expect(koiboxMoveKind(row, { startsAt: at("12:00"), endsAt: at("13:00"), staffId: 6 })).toBe("both");
  });
});
