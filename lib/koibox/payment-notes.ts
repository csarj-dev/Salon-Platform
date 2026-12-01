// Lo que Koibox debe contar de los pagos de una cita: unas líneas en las observaciones (para que
// recepción cuadre la caja) y la etiqueta de la web. Lógica pura: quien llama
// (lib/koibox-sync.ts) lee los datos de nuestra base.
import { DateTime } from "luxon";
import { formatPrice } from "../format";
import { WEB_TAG, type WebTag } from "./statuses";

export type PaymentFacts = {
  depositPaid: boolean; // el depósito está pagado (con tarjeta, validado a mano o con un guardado)
  // Pagos con tarjeta cobrados (y quizá devueltos después)
  cards: {
    amountCents: number;
    orderCode: string;
    collectorLabel: string; // a qué TPV entró
    test: boolean; // TPV de pruebas
    refundedAt: Date | null;
  }[];
  // Depósitos guardados con los que se pagó esta cita
  usedSaved: { amountCents: number; sourceAppointmentId: number }[];
  // Depósitos que se guardaron de esta cita (al anularla a tiempo o al cobrarla entera en caja)
  savedFrom: { amountCents: number; expiresAt: Date; origin: string }[];
};

// tag: la etiqueta de la web que toca · "remove": quitarla (se devolvió todo) · null: no tocarla
export type PaymentNotes = { lines: string[]; tag: WebTag | "remove" | null };

// Una línea por espacio normal: Koibox y buildAppointmentNotes los dejan así, y así se reconocen
const clean = (line: string) => line.replace(/\s+/g, " ").trim();

export function paymentNotes(f: PaymentFacts, currency: string, zone: string): PaymentNotes {
  const money = (cents: number) => formatPrice(cents, "es-ES", currency);
  const day = (d: Date) => DateTime.fromJSDate(d, { zone }).toFormat("dd/MM/yyyy");
  const lines: string[] = [];
  for (const c of f.cards) {
    const test = c.test ? " · pruebas" : "";
    lines.push(`Depósito ${money(c.amountCents)} pagado online con tarjeta · pedido ${c.orderCode} · TPV ${c.collectorLabel}${test}`);
    // Koibox no deja crear ventas por la API: la devolución se apunta allí a mano
    if (c.refundedAt) {
      lines.push(
        `Depósito ${money(c.amountCents)} devuelto a la tarjeta el ${day(c.refundedAt)} · pedido ${c.orderCode} · hacer la venta rectificativa en Koibox (Caja → Buscar ventas)`,
      );
    }
  }
  for (const u of f.usedSaved) {
    lines.push(`Depósito ${money(u.amountCents)} pagado con un depósito guardado (de la reserva web #${u.sourceAppointmentId})`);
  }
  // Lo guarda la web (la clienta lo usa sola al reservar): si recepción lo cargara también en el
  // monedero de Koibox, se podría gastar dos veces (decisión del 1-dic)
  const notInWallet = "no cargarlo en el monedero: la clienta lo usa al reservar en la web";
  for (const s of f.savedFrom) {
    lines.push(
      s.origin === "paid_in_full"
        ? `Pagó el servicio entero: depósito ${money(s.amountCents)} guardado para otra cita hasta el ${day(s.expiresAt)} · ${notInWallet}`
        : `Depósito ${money(s.amountCents)} guardado para otra cita hasta el ${day(s.expiresAt)} · ${notInWallet}`,
    );
  }

  const refundedAll = f.cards.length > 0 && f.cards.every((c) => c.refundedAt !== null) && f.usedSaved.length === 0;
  const tag =
    f.savedFrom.length > 0 ? WEB_TAG.DEPOSIT_SAVED : refundedAll ? "remove" : f.depositPaid ? WEB_TAG.DEPOSIT_PAID : null;
  return { lines: lines.map(clean), tag };
}

// Las notas con las líneas que aún no tienen, al final. null = ya estaban todas (repetir no duplica).
export function withNoteLines(current: string | null | undefined, lines: string[]): string | null {
  const have = new Set((current ?? "").split("\n").map(clean));
  const missing = lines.map(clean).filter((l) => l && !have.has(l));
  if (missing.length === 0) return null;
  return [current?.trim(), ...missing].filter(Boolean).join("\n");
}