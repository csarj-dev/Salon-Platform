// Cómo está el cuadre de un pago web en la pantalla «Reservas web» (tablero E3). Lógica pura:
// junta lo que leímos de las ventas de Koibox (lib/koibox-sales.ts) con la marca a mano.
import type { SaleCheck } from "./koibox/sales";

// reconciled: venta «Online» vista en Koibox · manual: marcada a mano · upcoming: la cita aún no ha
// llegado · unchecked: sin leer (o el salón no trabaja con Koibox) · no_sale: cita sin cerrar en caja
// not_online: cobrada en caja de otra forma · refund_pending: devuelta sin rectificativa · refunded
export type ReconcileState =
  | "reconciled" | "manual" | "upcoming" | "unchecked" | "no_sale" | "not_online" | "refund_pending" | "refunded";

export type ReconcileInput = {
  status: "paid" | "refunded";
  check: SaleCheck | null;
  reconciledAt: Date | null;
  startsAt: Date;
};

export function reconcileState(p: ReconcileInput, now: Date): ReconcileState {
  if (p.reconciledAt) return "manual";
  if (p.status === "refunded") return p.check === "refund_pending" ? "refund_pending" : "refunded";
  if (p.check === "online") return "reconciled";
  if (p.startsAt.getTime() > now.getTime()) return "upcoming";
  if (p.check === "not_online") return "not_online";
  if (p.check === "no_sale") return "no_sale";
  return "unchecked";
}

export const RECONCILE_TONE: Record<ReconcileState, "ok" | "wait" | "bad" | "neutral"> = {
  reconciled: "ok",
  manual: "ok",
  upcoming: "neutral",
  unchecked: "wait",
  no_sale: "wait",
  not_online: "bad",
  refund_pending: "bad",
  refunded: "neutral",
};

// ¿Le falta algo en Koibox? (lo que cuenta «Por cuadrar» y lo que marca «Marcar todas»)
export function needsReconcile(state: ReconcileState): boolean {
  return state === "unchecked" || state === "no_sale" || state === "not_online" || state === "refund_pending";
}