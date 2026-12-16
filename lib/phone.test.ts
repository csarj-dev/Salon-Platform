import { describe, expect, it } from "vitest";
import { displayPhone, normalizePhone, phoneLookupKeys } from "./phone";

describe("normalizePhone", () => {
  it("el mismo móvil escrito de varias formas queda igual", () => {
    for (const v of ["641983016", "641 98 30 16", "641-983-016", "+34641983016", "+34 641 983 016", "0034641983016", "34641983016"]) {
      expect(normalizePhone(v, "34")).toBe("+34641983016");
    }
  });

  it("con prefijo de otro país, se queda el suyo", () => {
    expect(normalizePhone("+44 7700 900123", "34")).toBe("+447700900123");
    expect(normalizePhone("0044 7700900123", "34")).toBe("+447700900123");
  });

  it("un número nacional que empieza por las cifras del prefijo no se confunde", () => {
    // 9 cifras que empiezan por 34: es nacional, le falta el prefijo
    expect(normalizePhone("341234567", "34")).toBe("+34341234567");
  });

  it("otro prefijo de salón (Portugal)", () => {
    expect(normalizePhone("912345678", "351")).toBe("+351912345678");
  });
});

describe("phoneLookupKeys", () => {
  it("la normalizada primero y las formas antiguas", () => {
    expect(phoneLookupKeys("641 983 016", "34")).toEqual(["+34641983016", "0034641983016", "34641983016", "641983016"]);
  });

  it("de otro país, sin forma nacional", () => {
    expect(phoneLookupKeys("+447700900123", "34")).toEqual(["+447700900123", "00447700900123", "447700900123"]);
  });
});

describe("displayPhone", () => {
  it("nacional con espacios; de otro país con 00 delante", () => {
    expect(displayPhone("+34641983016", "34")).toBe("641 983 016");
    expect(displayPhone("+447700900123", "34")).toBe("00 447700900123");
  });
});
