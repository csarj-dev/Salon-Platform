import { describe, expect, it } from "vitest";
import { needsReconcile, reconcileState, type ReconcileInput } from "./payment-reconcile";

const NOW = new Date("2026-11-25T12:00:00Z");
const past = new Date("2026-11-24T10:00:00Z");
const future = new Date("2026-11-30T10:00:00Z");
const p = (patch: Partial<ReconcileInput> = {}): ReconcileInput => ({
  status: "paid",
  check: null,
  reconciledAt: null,
  startsAt: past,
  ...patch,
});

describe("reconcileState", () => {
  it("con la venta «Online» en Koibox, cuadrada; marcada a mano también", () => {
    expect(reconcileState(p({ check: "online" }), NOW)).toBe("reconciled");
    expect(reconcileState(p({ check: "not_online", reconciledAt: NOW }), NOW)).toBe("manual");
  });

  it("cita por llegar: aún no toca (salvo que ya esté cuadrada)", () => {
    expect(reconcileState(p({ startsAt: future }), NOW)).toBe("upcoming");
    expect(reconcileState(p({ startsAt: future, check: "online" }), NOW)).toBe("reconciled");
  });

  it("cita pasada: sin cerrar, cobrada de otra forma o sin leer todavía", () => {
    expect(reconcileState(p({ check: "no_sale" }), NOW)).toBe("no_sale");
    expect(reconcileState(p({ check: "not_online" }), NOW)).toBe("not_online");
    expect(reconcileState(p(), NOW)).toBe("unchecked");
  });

  it("devuelta: falta la rectificativa o ya está", () => {
    expect(reconcileState(p({ status: "refunded", check: "refund_pending" }), NOW)).toBe("refund_pending");
    expect(reconcileState(p({ status: "refunded", check: "refund_done" }), NOW)).toBe("refunded");
    expect(reconcileState(p({ status: "refunded" }), NOW)).toBe("refunded");
  });

  it("por cuadrar: lo que espera algo de recepción", () => {
    expect(["unchecked", "no_sale", "not_online", "refund_pending"].every((s) => needsReconcile(s as never))).toBe(true);
    expect(["reconciled", "manual", "upcoming", "refunded"].some((s) => needsReconcile(s as never))).toBe(false);
  });
});