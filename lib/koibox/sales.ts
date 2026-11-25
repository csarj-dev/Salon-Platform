// ¿Está apuntado en Koibox lo que se cobró por la web? Koibox no deja crear ventas por la API
// (respuesta de nov. 2026), así que recepción hace la venta «Online» en la caja y nosotros la
// leemos. Lógica pura: quien llama (lib/koibox-sales.ts) pide las ventas de cada cita.
import { refId, type KoiboxSale } from "./types";

// Forma de pago «Online» en Koibox
export const KOIBOX_PAYMENT_ONLINE = 8;

// online: hay una venta «Online» por el importe del pago · not_online: hay venta, pero no así
// no_sale: la cita aún no tiene venta · refund_pending: se devolvió y la venta «Online» sigue sin
// rectificar · refund_done: se devolvió y está rectificada (o nunca se apuntó)
export type SaleCheck = "online" | "not_online" | "no_sale" | "refund_pending" | "refund_done";

export const SALE_CHECKS: readonly SaleCheck[] = ["online", "not_online", "no_sale", "refund_pending", "refund_done"];

// ¿Ya no hay que volver a mirarla? (salvo que el pago cambie: p. ej. se devuelva después)
export function saleSettled(check: SaleCheck | null, refunded: boolean): boolean {
  return refunded ? check === "refund_done" : check === "online";
}

export function checkSales(
  p: { amountCents: number; refunded: boolean },
  sales: KoiboxSale[],
): { check: SaleCheck; saleId: number | null } {
  // Las rectificativas no cuentan como venta de la cita: solo dicen qué venta se deshizo
  const own = sales.filter((s) => s.venta_original_rectificar == null);
  const rectifiedIds = new Set(sales.map((s) => s.venta_original_rectificar).filter((id): id is number => id != null));
  const online = own.filter(
    (s) => refId(s.forma_pago) === KOIBOX_PAYMENT_ONLINE && Math.round(Number(s.total) * 100) === p.amountCents,
  );
  const isRectified = (s: KoiboxSale) => s.is_rectificada === true || rectifiedIds.has(s.id);

  if (p.refunded) {
    const open = online.find((s) => !isRectified(s));
    if (open) return { check: "refund_pending", saleId: open.id };
    return { check: "refund_done", saleId: online[0]?.id ?? null };
  }
  const match = online.find((s) => !isRectified(s));
  if (match) return { check: "online", saleId: match.id };
  const live = own.filter((s) => !isRectified(s));
  if (live.length > 0) return { check: "not_online", saleId: null };
  return { check: "no_sale", saleId: null };
}