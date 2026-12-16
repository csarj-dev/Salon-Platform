import { describe, expect, it } from "vitest";
import { KOIBOX_PAYMENT_ONLINE, checkSales, saleSettled } from "./sales";
import type { KoiboxSale } from "./types";

const sale = (patch: Partial<KoiboxSale> = {}): KoiboxSale => ({
  id: 1,
  total: 15,
  forma_pago: { value: KOIBOX_PAYMENT_ONLINE, text: "Online" },
  cita: 900,
  ...patch,
});
const paid = { amountCents: 1500, refunded: false };
const refunded = { amountCents: 1500, refunded: true };

describe("checkSales", () => {
  it("una venta «Online» por el mismo importe: cuadrada (también con forma_pago como número)", () => {
    expect(checkSales(paid, [sale()])).toEqual({ check: "online", saleId: 1 });
    expect(checkSales(paid, [sale({ id: 2, forma_pago: 8, total: 15.0 })])).toEqual({ check: "online", saleId: 2 });
  });

  it("venta en efectivo, o «Online» por otro importe: falta apuntarlo como «Online»", () => {
    expect(checkSales(paid, [sale({ forma_pago: { value: 1, text: "Efectivo" }, total: 60 })])).toEqual({
      check: "not_online",
      saleId: null,
    });
    expect(checkSales(paid, [sale({ total: 60 })]).check).toBe("not_online");
  });

  it("sin ventas: la cita aún no se ha cerrado en caja", () => {
    expect(checkSales(paid, [])).toEqual({ check: "no_sale", saleId: null });
  });

  it("una venta «Online» ya rectificada no cuadra un pago que sigue cobrado", () => {
    expect(checkSales(paid, [sale({ is_rectificada: true })]).check).toBe("no_sale");
    expect(checkSales(paid, [sale(), sale({ id: 2, total: -15, venta_original_rectificar: 1 })]).check).toBe("no_sale");
  });

  it("devuelto: falta la rectificativa hasta que se hace; si nunca se apuntó, no hay nada que rectificar", () => {
    expect(checkSales(refunded, [sale()])).toEqual({ check: "refund_pending", saleId: 1 });
    expect(checkSales(refunded, [sale({ is_rectificada: true })])).toEqual({ check: "refund_done", saleId: 1 });
    expect(checkSales(refunded, [sale(), sale({ id: 2, total: -15, venta_original_rectificar: 1 })])).toEqual({
      check: "refund_done",
      saleId: 1,
    });
    expect(checkSales(refunded, [])).toEqual({ check: "refund_done", saleId: null });
  });
});

describe("saleSettled", () => {
  it("cobrado y cuadrado, o devuelto y rectificado: ya no hay que mirarlo", () => {
    expect(saleSettled("online", false)).toBe(true);
    expect(saleSettled("online", true)).toBe(false); // se devolvió después: hay que mirar la rectificativa
    expect(saleSettled("refund_done", true)).toBe(true);
    expect(saleSettled("no_sale", false)).toBe(false);
    expect(saleSettled(null, false)).toBe(false);
  });
});