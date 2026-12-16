import { describe, expect, it } from "vitest";
import {
  isKoiboxWebhookToken, koiboxWebhookAppointmentId, koiboxWebhookToken, koiboxWebhookUrl,
} from "./webhook-token";

const SECRET = "secreto-de-prueba";

describe("token de los avisos de Koibox", () => {
  it("uno por cuenta, siempre el mismo con el mismo secreto", () => {
    const salon = koiboxWebhookToken("salon", SECRET);
    expect(salon).toMatch(/^[0-9a-f]{40}$/);
    expect(koiboxWebhookToken("salon", SECRET)).toBe(salon);
    expect(koiboxWebhookToken("luz", SECRET)).not.toBe(salon);
    expect(koiboxWebhookToken("salon", "otro")).not.toBe(salon);
  });

  it("solo vale el de esa cuenta y con secreto", () => {
    const salon = koiboxWebhookToken("salon", SECRET);
    expect(isKoiboxWebhookToken("salon", salon, SECRET)).toBe(true);
    expect(isKoiboxWebhookToken("luz", salon, SECRET)).toBe(false);
    expect(isKoiboxWebhookToken("salon", salon.slice(0, 39), SECRET)).toBe(false);
    expect(isKoiboxWebhookToken("salon", "x".repeat(40), SECRET)).toBe(false);
    expect(isKoiboxWebhookToken("salon", salon, undefined)).toBe(false);
  });

  it("la dirección que se da de alta", () => {
    expect(koiboxWebhookUrl("https://web.example.com/", "salon", SECRET)).toBe(
      `https://web.example.com/api/koibox/webhook/salon/${koiboxWebhookToken("salon", SECRET)}`,
    );
  });

  it("del aviso solo se toma el id de la cita", () => {
    expect(koiboxWebhookAppointmentId({ id: 48683988, titulo: "Laminado" })).toBe(48683988);
    expect(koiboxWebhookAppointmentId({ id: "48683988" })).toBeNull();
    expect(koiboxWebhookAppointmentId(null)).toBeNull();
    expect(koiboxWebhookAppointmentId("texto")).toBeNull();
  });
});
