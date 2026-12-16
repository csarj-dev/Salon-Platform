import { describe, expect, it } from "vitest";
import { absoluteUrl, alternatesFor, clip, isIndexable, localizedPath } from "./seo";

const routing = { locales: ["es", "en"], defaultLocale: "es" };

describe("isIndexable", () => {
  it("en Vercel, solo producción", () => {
    expect(isIndexable({ VERCEL_ENV: "production" })).toBe(true);
    expect(isIndexable({ VERCEL_ENV: "preview" })).toBe(false);
  });

  it("fuera de Vercel, sí, salvo SEO_NOINDEX=true", () => {
    expect(isIndexable({})).toBe(true);
    expect(isIndexable({ SEO_NOINDEX: "true" })).toBe(false);
    expect(isIndexable({ VERCEL_ENV: "production", SEO_NOINDEX: "true" })).toBe(false);
  });
});

describe("alternatesFor", () => {
  it("canónica en su idioma, las demás versiones y x-default", () => {
    expect(alternatesFor("en", "/services/laminado", routing)).toEqual({
      canonical: "/en/services/laminado",
      languages: { es: "/es/services/laminado", en: "/en/services/laminado", "x-default": "/es/services/laminado" },
    });
  });

  it("la portada sin barra final", () => {
    expect(localizedPath("es", "/")).toBe("/es");
    expect(alternatesFor("es", "/", routing).canonical).toBe("/es");
  });
});

describe("clip y absoluteUrl", () => {
  it("recorta por una palabra y deja los textos cortos", () => {
    expect(clip("Corto")).toBe("Corto");
    const long = "palabra ".repeat(40);
    const out = clip(long);
    expect(out.length).toBeLessThanOrEqual(155);
    expect(out.endsWith("…")).toBe(true);
  });

  it("rutas de /public a URL completa", () => {
    expect(absoluteUrl("/salons/x/hero.webp", { APP_URL: "https://ejemplo.com/" })).toBe("https://ejemplo.com/salons/x/hero.webp");
    expect(absoluteUrl("https://cdn.example.com/a.jpg")).toBe("https://cdn.example.com/a.jpg");
  });
});
