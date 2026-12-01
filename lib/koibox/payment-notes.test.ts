import { describe, expect, it } from "vitest";
import { paymentNotes, withNoteLines, type PaymentFacts } from "./payment-notes";
import { WEB_TAG } from "./statuses";

const ZONE = "Atlantic/Canary";
const none: PaymentFacts = { depositPaid: false, cards: [], usedSaved: [], savedFrom: [] };
const card = { amountCents: 1500, orderCode: "1234ABCD5678", collectorLabel: "Salón", test: false, refundedAt: null };
const notes = (f: Partial<PaymentFacts>) => paymentNotes({ ...none, ...f }, "EUR", ZONE);

describe("paymentNotes", () => {
  it("pago con tarjeta: importe, pedido y TPV; etiqueta de pagado", () => {
    expect(notes({ depositPaid: true, cards: [card] })).toEqual({
      lines: ["Depósito 15,00 € pagado online con tarjeta · pedido 1234ABCD5678 · TPV Salón"],
      tag: WEB_TAG.DEPOSIT_PAID,
    });
    expect(notes({ depositPaid: true, cards: [{ ...card, test: true }] }).lines[0]).toMatch(/ · pruebas$/);
  });

  it("devuelto: la línea de la devolución y fuera la etiqueta de la web", () => {
    expect(notes({ depositPaid: true, cards: [{ ...card, refundedAt: new Date("2026-11-20T10:00:00Z") }] })).toEqual({
      lines: [
        "Depósito 15,00 € pagado online con tarjeta · pedido 1234ABCD5678 · TPV Salón",
        "Depósito 15,00 € devuelto a la tarjeta el 20/11/2026 · pedido 1234ABCD5678 · hacer la venta rectificativa en Koibox (Caja → Buscar ventas)",
      ],
      tag: "remove",
    });
  });

  it("pagada con un depósito guardado: de qué cita salió", () => {
    expect(notes({ depositPaid: true, usedSaved: [{ amountCents: 1500, sourceAppointmentId: 81 }] })).toEqual({
      lines: ["Depósito 15,00 € pagado con un depósito guardado (de la reserva web #81)"],
      tag: WEB_TAG.DEPOSIT_PAID,
    });
  });

  it("depósito guardado de esta cita: en caja o al anular, con hasta cuándo vale y que no va al monedero", () => {
    const expiresAt = new Date("2027-05-25T09:00:00Z");
    const atTill = notes({ depositPaid: true, cards: [card], savedFrom: [{ amountCents: 1500, expiresAt, origin: "paid_in_full" }] });
    expect(atTill.tag).toBe(WEB_TAG.DEPOSIT_SAVED);
    expect(atTill.lines.at(-1)).toBe(
      "Pagó el servicio entero: depósito 15,00 € guardado para otra cita hasta el 25/05/2027 · no cargarlo en el monedero: la clienta lo usa al reservar en la web",
    );
    const cancelled = notes({ depositPaid: true, savedFrom: [{ amountCents: 1500, expiresAt, origin: "cancelled" }] });
    expect(cancelled.lines).toEqual([
      "Depósito 15,00 € guardado para otra cita hasta el 25/05/2027 · no cargarlo en el monedero: la clienta lo usa al reservar en la web",
    ]);
  });

  it("sin pagos: nada que apuntar y la etiqueta no se toca", () => {
    expect(notes({})).toEqual({ lines: [], tag: null });
  });
});

describe("withNoteLines", () => {
  it("añade al final solo lo que falta; repetir no duplica", () => {
    const first = withNoteLines("Reserva web #42\nClienta: Laura", ["Línea A", "Línea B"]);
    expect(first).toBe("Reserva web #42\nClienta: Laura\nLínea A\nLínea B");
    expect(withNoteLines(first, ["Línea A", "Línea B"])).toBeNull();
    expect(withNoteLines(first, ["Línea A", "Línea C"])).toBe(`${first}\nLínea C`);
  });

  it("reconoce la línea aunque cambien los espacios (el € de Intl lleva espacio duro)", () => {
    expect(withNoteLines("Depósito 15,00 € pagado", ["Depósito 15,00\u00a0€ pagado"])).toBeNull();
    expect(withNoteLines(null, ["Línea A"])).toBe("Línea A");
  });
});