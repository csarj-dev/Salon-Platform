import { describe, expect, it } from "vitest";
import { koiboxClientPhone, koiboxServiceIds } from "./adopt-parse";
import type { KoiboxAppointment } from "./types";

describe("koiboxClientPhone", () => {
  it("móvil del salón: tal cual, sin espacios", () => {
    expect(koiboxClientPhone({ value: 1, movil: "611 222 333", prefijo_tel: "34" }, "34")).toBe("611222333");
    expect(koiboxClientPhone({ value: 1, movil: "611222333" }, "34")).toBe("611222333");
  });

  it("con otro prefijo: con «+» delante; si ya lo lleva, se respeta", () => {
    expect(koiboxClientPhone({ value: 1, movil: "7911123456", prefijo_tel: "44" }, "34")).toBe("+447911123456");
    expect(koiboxClientPhone({ value: 1, movil: "+447911123456" }, "34")).toBe("+447911123456");
  });

  it("sin móvil, o uno que no vale: null", () => {
    expect(koiboxClientPhone({ value: 1, movil: "" }, "34")).toBeNull();
    expect(koiboxClientPhone({ value: 1, movil: "123" }, "34")).toBeNull();
    expect(koiboxClientPhone(900, "34")).toBeNull();
    expect(koiboxClientPhone(null, "34")).toBeNull();
  });
});

describe("koiboxServiceIds", () => {
  const appt = (servicios: unknown) => ({ servicios }) as KoiboxAppointment;
  it("objetos con id y nombre, o números", () => {
    expect(koiboxServiceIds(appt([{ id: 501, nombre: "Lifting" }, 502]))).toEqual([
      { id: 501, name: "Lifting" },
      { id: 502, name: null },
    ]);
    expect(koiboxServiceIds(appt(undefined))).toEqual([]);
  });
});
