import { describe, expect, it } from "vitest";
import {
  KOIBOX_STATUS, WEB_TAG, buildAppointmentNotes, freesSlot, sameTags, tagId, tagIdsFrom, withWebTag, withoutWebTag,
} from "./statuses";

describe("freesSlot", () => {
  it("las anuladas y eliminadas liberan el hueco; el resto no", () => {
    expect(freesSlot(KOIBOX_STATUS.CANCELLED)).toBe(true);
    expect(freesSlot(KOIBOX_STATUS.CANCELLED_BY_CLIENT)).toBe(true);
    expect(freesSlot(KOIBOX_STATUS.DELETED)).toBe(true);
    expect(freesSlot(KOIBOX_STATUS.PENDING)).toBe(false);
    expect(freesSlot(KOIBOX_STATUS.COMPLETED)).toBe(false);
    expect(freesSlot(KOIBOX_STATUS.NO_SHOW)).toBe(false);
    expect(freesSlot(null)).toBe(false);
  });
});

// Ids de la cuenta de prueba: 605 pago pendiente, 606 depósito pagado, 607 pagada entera, 608 guardado
const IDS = tagIdsFrom({ paymentPending: 605, depositPaid: 606, paidInFull: 607, depositSaved: 608 });

describe("tagIdsFrom", () => {
  it("pasa los nombres cortos del config a las etiquetas de la web; las que faltan no salen", () => {
    expect(IDS).toEqual({
      [WEB_TAG.PAYMENT_PENDING]: 605,
      [WEB_TAG.DEPOSIT_PAID]: 606,
      [WEB_TAG.PAID_IN_FULL]: 607,
      [WEB_TAG.DEPOSIT_SAVED]: 608,
    });
    expect(tagIdsFrom({ depositPaid: 606 })).toEqual({ [WEB_TAG.DEPOSIT_PAID]: 606 });
    expect(tagIdsFrom(undefined)).toEqual({});
  });
});

describe("tagId", () => {
  it("lee el id como número o dentro de un objeto", () => {
    expect(tagId(605)).toBe(605);
    expect(tagId({ id: 605, name: WEB_TAG.PAYMENT_PENDING })).toBe(605);
    expect(tagId({ name: "Sin id" })).toBeNull();
  });
});

describe("withWebTag", () => {
  it("cambia la etiqueta de la web por id y conserva las del salón", () => {
    const current = [{ id: 700, name: "VIP" }, { id: 605, name: WEB_TAG.PAYMENT_PENDING }];
    expect(withWebTag(current, WEB_TAG.DEPOSIT_PAID, IDS)).toEqual([700, 606]);
    // Koibox puede devolverlas como números
    expect(withWebTag([700, 605], WEB_TAG.DEPOSIT_PAID, IDS)).toEqual([700, 606]);
  });

  it("funciona sin etiquetas previas", () => {
    expect(withWebTag(undefined, WEB_TAG.PAID_IN_FULL, IDS)).toEqual([607]);
  });

  it("si la cuenta no tiene id para esa etiqueta, no toca nada", () => {
    expect(withWebTag([700], WEB_TAG.DEPOSIT_PAID, {})).toBeNull();
  });
});

describe("withoutWebTag y sameTags", () => {
  it("quita solo las de la web", () => {
    expect(withoutWebTag([{ id: 700 }, { id: 606 }], IDS)).toEqual([700]);
    expect(withoutWebTag([700, 606], {})).toEqual([700, 606]);
  });

  it("compara por id y en orden", () => {
    expect(sameTags([{ id: 700 }, 606], [700, 606])).toBe(true);
    expect(sameTags([606, 700], [700, 606])).toBe(false);
    expect(sameTags(undefined, [])).toBe(true);
  });
});

describe("buildAppointmentNotes", () => {
  it("una línea por dato, sin líneas vacías", () => {
    expect(
      buildAppointmentNotes({
        ref: 42,
        clientName: "Marta Ruiz",
        clientEmail: "marta@ejemplo.com",
        lines: ["  Depósito 10,00 €   ref. B2M9Q1 ", "   "],
      }),
    ).toBe("Reserva web #42\nClienta: Marta Ruiz\nCorreo: marta@ejemplo.com\nDepósito 10,00 € ref. B2M9Q1");
  });

  it("sin correo no pone la línea", () => {
    expect(buildAppointmentNotes({ ref: 1, clientName: "Ana" })).toBe("Reserva web #1\nClienta: Ana");
  });
});