import { describe, expect, it } from "vitest";
import { assertProductionAppUrl } from "./app-url";

const check = (APP_URL: string | undefined, VERCEL_ENV: string | undefined = "production") => () =>
  assertProductionAppUrl({ APP_URL, VERCEL_ENV });

describe("assertProductionAppUrl", () => {
  it("deja pasar un dominio público", () => {
    expect(check("https://salon.example.com")).not.toThrow();
    expect(check(" https://salon.example.com/ ")).not.toThrow();
    expect(check("https://localhost.example.com")).not.toThrow();
  });

  it("falla si falta o está vacía", () => {
    expect(check(undefined)).toThrow("Falta APP_URL");
    expect(check("  ")).toThrow("Falta APP_URL");
  });

  it("falla si no es una dirección completa", () => {
    expect(check("salon.example.com")).toThrow("no es una dirección válida");
    expect(check("https://")).toThrow("no es una dirección válida");
  });

  it.each(["http://localhost:3000", "https://LOCALHOST", "http://app.localhost", "http://127.0.0.1:3000", "http://0.0.0.0", "http://[::1]:3000"])(
    "falla si apunta a este ordenador: %s",
    (url) => expect(check(url)).toThrow("apunta a este ordenador"),
  );

  it("no hace nada en local ni en las previews", () => {
    expect(() => assertProductionAppUrl({})).not.toThrow();
    expect(check("http://localhost:3000", "preview")).not.toThrow();
  });
});
