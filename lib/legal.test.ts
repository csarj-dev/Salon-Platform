import { describe, expect, it } from "vitest";
import { depositHolders, fill, isLegalPage, legalFacts, legalKey, processorsFor } from "./legal";
import { salonConfigSchema } from "./salon-config";

const base = { name: "Salón de prueba", timezone: "Europe/Madrid", locales: ["es"], defaultLocale: "es", booking: {} };

describe("páginas", () => {
  it("solo las cuatro; booking-terms usa la clave bookingTerms", () => {
    expect(isLegalPage("privacy")).toBe(true);
    expect(isLegalPage("otra")).toBe(false);
    expect(legalKey("booking-terms")).toBe("bookingTerms");
  });
});

describe("legalFacts y fill", () => {
  it("lo que falta sale como pendiente; el titular cae al nombre del salón", () => {
    const config = salonConfigSchema.parse({ ...base, contact: { email: "hola@example.com" } });
    const f = legalFacts(config, "https://ejemplo.com", "[pendiente]");
    expect(f).toMatchObject({ owner: "Salón de prueba", taxId: "[pendiente]", email: "hola@example.com", site: "ejemplo.com" });
    expect(fill("Es de {owner}, NIF {taxId}. {otro}", f)).toBe("Es de Salón de prueba, NIF [pendiente]. {otro}");
  });

  it("con legal en el config, sus datos", () => {
    const config = salonConfigSchema.parse({
      ...base,
      legal: { owner: "Ejemplo SL", taxId: "B00000000", address: "Calle Falsa 1", email: "privacidad@example.com" },
    });
    expect(legalFacts(config, "http://x", "?")).toMatchObject({ owner: "Ejemplo SL", taxId: "B00000000", email: "privacidad@example.com" });
    expect(config.legal.reviewed).toBe(false);
  });
});

describe("processorsFor y depositHolders", () => {
  it("sin Koibox ni tarjeta: la web y el correo; con un solo cobrador, sin lista de titulares", () => {
    const config = salonConfigSchema.parse(base);
    expect(processorsFor(config)).toEqual(["hosting", "email"]);
    expect(depositHolders(config)).toEqual([]);
  });

  it("con varios cobradores y tarjeta: Redsys y la lista de titulares", () => {
    const config = salonConfigSchema.parse({
      ...base,
      contact: { whatsapp: "34600000000" },
      payments: {
        defaultCollector: "salon",
        collectors: { salon: { label: "Salón", deposit: { mode: "card" } }, luz: { label: "Luz" } },
      },
    });
    expect(processorsFor(config)).toContain("redsys");
    expect(depositHolders(config)).toEqual(["Salón", "Luz"]);
  });
});
