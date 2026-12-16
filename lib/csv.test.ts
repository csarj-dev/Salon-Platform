import { describe, expect, it } from "vitest";
import { csvMoney, toCsv } from "./csv";

describe("toCsv", () => {
  it("BOM, «;», CRLF y comillas solo donde hace falta", () => {
    const out = toCsv(["id", "nombre", "nota"], [
      [1, "Laura", null],
      [2, 'Marta "la de Adeje"', "uno;dos"],
    ]);
    expect(out).toBe('﻿id;nombre;nota\r\n1;Laura;\r\n2;"Marta ""la de Adeje""";"uno;dos"\r\n');
  });
});

describe("toCsv y Excel", () => {
  it("un texto que empieza por = + - @ no se abre como fórmula; los números negativos sí quedan", () => {
    const out = toCsv(["a", "b", "c"], [["=HYPERLINK(\"x\")", "@x", "-15,00"]]);
    expect(out).toBe('\uFEFFa;b;c\r\n"\'=HYPERLINK(""x"")";\'@x;-15,00\r\n');
  });
});

describe("csvMoney", () => {
  it("céntimos a euros con coma", () => {
    expect(csvMoney(4550)).toBe("45,50");
    expect(csvMoney(5)).toBe("0,05");
    expect(csvMoney(-1500)).toBe("-15,00");
    expect(csvMoney(null)).toBe("");
  });
});
