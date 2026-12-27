import { describe, expect, it } from "vitest";
import { resendKind } from "./resend-kind";

describe("resendKind", () => {
  it("confirmada → confirmación; cancelada → cancelación", () => {
    expect(resendKind("booked")).toBe("confirmation");
    expect(resendKind("cancelled")).toBe("cancellation");
  });

  it("falta el depósito → el correo con el enlace de pago", () => {
    expect(resendKind("pending_deposit")).toBe("deposit_pending");
  });

  it("el resto de estados no se reenvía", () => {
    for (const s of ["expired", "completed", "no_show"]) {
      expect(resendKind(s)).toBeNull();
    }
  });
});