import { describe, expect, it } from "vitest";
import { findWebAppointment, koiboxPatchFor, toKoiboxAppointment, type WebBooking } from "./booking";
import { KOIBOX_STATUS, WEB_TAG, tagIdsFrom } from "./statuses";
import type { KoiboxAppointment } from "./types";

const ZONE = "Atlantic/Canary";
// Ids de las etiquetas de la web en la cuenta (como en el config)
const TAGS = tagIdsFrom({ paymentPending: 605, depositPaid: 606, paidInFull: 607, depositSaved: 608 });

const booking: WebBooking = {
  ref: 42,
  serviceName: "Laminado de cejas",
  // 10:30 en Canarias (noviembre: UTC+0)
  startsAt: new Date("2026-11-05T10:30:00Z"),
  endsAt: new Date("2026-11-05T11:30:00Z"),
  zone: ZONE,
  koiboxUserId: 101,
  koiboxClientId: 7,
  koiboxServiceIds: [111],
  clientName: "Laura Gómez",
  clientEmail: "laura@example.com",
  deposit: null,
};

const inKoibox = (patch: Partial<KoiboxAppointment> = {}): KoiboxAppointment => ({
  id: 900,
  titulo: "Laminado de cejas",
  fecha: "2026-11-05",
  hora_inicio: "10:30:00",
  hora_fin: "11:30:00",
  user: 101,
  estado: KOIBOX_STATUS.PENDING,
  notas: "Reserva web #42\nClienta: Laura Gómez",
  // 700: etiqueta que puso el salón a mano; 605: la de la web
  tags: [{ id: 700, name: "VIP" }, { id: 605, name: WEB_TAG.PAYMENT_PENDING }],
  ...patch,
});

describe("toKoiboxAppointment", () => {
  it("cita pendiente con hora local del salón, clienta, servicio y notas", () => {
    expect(toKoiboxAppointment(booking)).toEqual({
      titulo: "Laminado de cejas",
      fecha: "2026-11-05",
      hora_inicio: "10:30:00",
      hora_fin: "11:30:00",
      user: 101,
      cliente: 7,
      servicios: [111],
      estado: KOIBOX_STATUS.PENDING,
      notas: "Reserva web #42\nClienta: Laura Gómez\nCorreo: laura@example.com",
      tags: [],
    });
  });

  it("usa la hora de Canarias también en horario de verano", () => {
    const summer = { ...booking, startsAt: new Date("2026-07-01T09:00:00Z"), endsAt: new Date("2026-07-01T10:00:00Z") };
    expect(toKoiboxAppointment(summer)).toMatchObject({ fecha: "2026-07-01", hora_inicio: "10:00:00", hora_fin: "11:00:00" });
  });


  it("con varios servicios los manda todos, en orden, y el título los une", () => {
    const r = toKoiboxAppointment({
      ...booking,
      serviceName: "Laminado de cejas + Diseño de cejas",
      koiboxServiceIds: [111, 112],
    });
    expect(r).toMatchObject({ titulo: "Laminado de cejas + Diseño de cejas", servicios: [111, 112] });
  });

  it("con depósito: etiqueta de pago pendiente (por su id) y una línea con importe y plazo", () => {
    const r = toKoiboxAppointment({
      ...booking,
      clientEmail: null,
      deposit: { cents: 1500, currency: "EUR", dueAt: new Date("2026-11-04T18:00:00Z") },
      tagIds: TAGS,
    });
    expect(r.tags).toEqual([605]);
    expect(r.notas?.split("\n")).toEqual([
      "Reserva web #42",
      "Clienta: Laura Gómez",
      // Intl pone un espacio duro antes del €; al limpiar las notas queda como espacio normal
      "Depósito 15,00 € pendiente de pago hasta el 04/11 18:00",
    ]);
  });
});

describe("toKoiboxAppointment · etiquetas", () => {
  it("si la cuenta no tiene los ids de las etiquetas, va sin etiqueta (las notas cuentan el depósito)", () => {
    const r = toKoiboxAppointment({
      ...booking,
      deposit: { cents: 1500, currency: "EUR", dueAt: new Date("2026-11-04T18:00:00Z") },
    });
    expect(r.tags).toEqual([]);
    expect(r.notas).toMatch(/Depósito 15,00 € pendiente de pago/);
  });
});

describe("toKoiboxAppointment · pagos", () => {
  it("pagada con un depósito guardado: etiqueta de pagado y la línea en las notas", () => {
    const r = toKoiboxAppointment({
      ...booking,
      clientEmail: null,
      payments: { lines: ["Depósito 15,00 € pagado con un depósito guardado (de la reserva web #81)"], tag: WEB_TAG.DEPOSIT_PAID },
      tagIds: TAGS,
    });
    expect(r.tags).toEqual([606]);
    expect(r.notas?.split("\n").at(-1)).toBe("Depósito 15,00 € pagado con un depósito guardado (de la reserva web #81)");
  });
});

describe("toKoiboxAppointment · cobrador", () => {
  it("si se indica, dice a quién se paga el depósito", () => {
    const r = toKoiboxAppointment({
      ...booking,
      deposit: { cents: 1500, currency: "EUR", dueAt: new Date("2026-11-04T18:00:00Z"), collector: "Amanda" },
    });
    expect(r.notas?.split("\n").at(-1)).toBe("Depósito 15,00 € (cobra Amanda) pendiente de pago hasta el 04/11 18:00");
  });
});

describe("koiboxPatchFor", () => {
  it("depósito pagado: cambia la etiqueta de la web y conserva las del salón", () => {
    expect(koiboxPatchFor({ kind: "deposit_paid" }, inKoibox(), undefined, TAGS)).toEqual({ tags: [700, 606] });
  });

  it("sin los ids de las etiquetas en la cuenta, no las toca", () => {
    expect(koiboxPatchFor({ kind: "deposit_paid" }, inKoibox())).toBeNull();
  });

  it("depósito vencido: anulada, con el motivo en las notas", () => {
    expect(koiboxPatchFor({ kind: "deposit_expired" }, inKoibox())).toEqual({
      estado: KOIBOX_STATUS.CANCELLED,
      notas: "Reserva web #42\nClienta: Laura Gómez\nAnulada: no se pagó el depósito a tiempo",
    });
  });

  it("cancelada por la clienta: 'anulada por el usuario'", () => {
    expect(koiboxPatchFor({ kind: "cancelled_by_client" }, inKoibox())).toMatchObject({
      estado: KOIBOX_STATUS.CANCELLED_BY_CLIENT,
    });
  });

  it("cancelada por el equipo: anulada, con el motivo si lo hay", () => {
    expect(koiboxPatchFor({ kind: "cancelled_by_staff", reason: "  Enferma\n" }, inKoibox({ notas: null })))
      .toEqual({ estado: KOIBOX_STATUS.CANCELLED, notas: "Anulada desde el panel: Enferma" });
    expect(koiboxPatchFor({ kind: "cancelled_by_staff" }, inKoibox({ notas: "" }))?.notas).toBe("Anulada desde el panel");
  });

  it("cambio de hora: anula esta y apunta la hora nueva", () => {
    const moved = { kind: "moved" as const, startsAt: new Date("2026-11-06T16:00:00Z"), zone: ZONE };
    const patch = koiboxPatchFor(moved, inKoibox());
    expect(patch?.estado).toBe(KOIBOX_STATUS.CANCELLED);
    expect(patch?.notas).toMatch(/\nCambiada de hora desde la web al 06\/11 16:00$/);
  });

  it("pagos: añade a las notas lo que falta y pone la etiqueta; repetir no hace nada", () => {
    const payments = { lines: ["Depósito 15,00 € pagado online con tarjeta · pedido 1234ABCD5678 · TPV Salón"], tag: WEB_TAG.DEPOSIT_PAID };
    const patch = koiboxPatchFor({ kind: "payments" }, inKoibox(), payments, TAGS);
    expect(patch).toEqual({
      tags: [700, 606],
      notas: "Reserva web #42\nClienta: Laura Gómez\nDepósito 15,00 € pagado online con tarjeta · pedido 1234ABCD5678 · TPV Salón",
    });
    expect(koiboxPatchFor({ kind: "payments" }, inKoibox({ tags: patch?.tags, notas: patch?.notas }), payments, TAGS)).toBeNull();
    // «Depósito pagado» con los datos de la tarjeta: etiqueta y nota a la vez
    expect(koiboxPatchFor({ kind: "deposit_paid" }, inKoibox(), payments, TAGS)).toEqual(patch);
  });

  it("devuelto: quita la etiqueta de la web; si ya está anulada, solo apunta la nota", () => {
    const refunded = { lines: ["Depósito 15,00 € devuelto a la tarjeta el 20/11/2026 · pedido 1234ABCD5678"], tag: "remove" as const };
    expect(koiboxPatchFor({ kind: "payments" }, inKoibox(), refunded, TAGS)).toEqual({
      tags: [700],
      notas: "Reserva web #42\nClienta: Laura Gómez\nDepósito 15,00 € devuelto a la tarjeta el 20/11/2026 · pedido 1234ABCD5678",
    });
    const cancelled = inKoibox({ estado: KOIBOX_STATUS.CANCELLED });
    expect(koiboxPatchFor({ kind: "payments" }, cancelled, refunded)).toEqual({
      notas: "Reserva web #42\nClienta: Laura Gómez\nDepósito 15,00 € devuelto a la tarjeta el 20/11/2026 · pedido 1234ABCD5678",
    });
    expect(koiboxPatchFor({ kind: "cancelled_by_staff" }, cancelled, refunded)?.notas).toMatch(/devuelto a la tarjeta/);
  });

  it("anulada con el depósito guardado: la nota de la anulación lo cuenta", () => {
    const saved = { lines: ["Depósito 15,00 € guardado para otra cita hasta el 25/05/2027"], tag: WEB_TAG.DEPOSIT_SAVED };
    expect(koiboxPatchFor({ kind: "cancelled_by_client" }, inKoibox(), saved)).toEqual({
      estado: KOIBOX_STATUS.CANCELLED_BY_CLIENT,
      notas:
        "Reserva web #42\nClienta: Laura Gómez\nAnulada por la clienta desde la web\nDepósito 15,00 € guardado para otra cita hasta el 25/05/2027",
    });
  });

  it("si ya está anulada en Koibox, no se toca (repetir no hace daño)", () => {
    for (const estado of [KOIBOX_STATUS.CANCELLED, KOIBOX_STATUS.CANCELLED_BY_CLIENT, { value: KOIBOX_STATUS.DELETED }]) {
      const current = inKoibox({ estado });
      expect(koiboxPatchFor({ kind: "deposit_expired" }, current)).toBeNull();
      expect(koiboxPatchFor({ kind: "cancelled_by_client" }, current)).toBeNull();
      expect(koiboxPatchFor({ kind: "deposit_paid" }, current)).toBeNull();
    }
  });
});

describe("findWebAppointment", () => {
  it("encuentra la nuestra por la primera línea de las notas, sin confundir #42 con #420", () => {
    const ours = inKoibox({ id: 1 });
    const other = inKoibox({ id: 2, notas: "Reserva web #420\nClienta: Otra" });
    const byPhone = inKoibox({ id: 3, notas: "Llamó por teléfono. Reserva web #42 no" });
    expect(findWebAppointment([other, byPhone, ours], 42)?.id).toBe(1);
    expect(findWebAppointment([other, byPhone], 42)).toBeNull();
  });

  it("ignora las anuladas (p. ej. la de antes de un cambio de hora)", () => {
    const old = inKoibox({ id: 1, estado: KOIBOX_STATUS.CANCELLED });
    const current = inKoibox({ id: 2 });
    expect(findWebAppointment([old, current], 42)?.id).toBe(2);
    expect(findWebAppointment([old], 42)).toBeNull();
  });
});