// La dirección secreta de los avisos (webhooks) de Koibox. Koibox no firma sus avisos (su
// documentación no habla de firmas ni secretos): la dirección lleva un token que solo conoce el
// servidor, y aun así el aviso solo sirve de timbre (se vuelve a leer la cita en Koibox).
// Lógica pura.
import { createHmac, timingSafeEqual } from "node:crypto";

export const KOIBOX_WEBHOOK_PATH = "/api/koibox/webhook";

// Token de una cuenta: HMAC de su nombre con el secreto (KOIBOX_WEBHOOK_SECRET), en hexadecimal
export function koiboxWebhookToken(account: string, secret: string): string {
  return createHmac("sha256", secret).update(`koibox-webhook:${account}`).digest("hex").slice(0, 40);
}

// ¿El token de la dirección es el de esa cuenta? (sin dar pistas por el tiempo de respuesta)
export function isKoiboxWebhookToken(account: string, token: string, secret: string | undefined): boolean {
  if (!secret || !/^[0-9a-f]{40}$/.test(token)) return false;
  return timingSafeEqual(Buffer.from(token), Buffer.from(koiboxWebhookToken(account, secret)));
}

// Dirección completa que se da de alta en Koibox (base: APP_URL, en https)
export function koiboxWebhookUrl(base: string, account: string, secret: string): string {
  return `${base.replace(/\/+$/, "")}${KOIBOX_WEBHOOK_PATH}/${account}/${koiboxWebhookToken(account, secret)}`;
}

// El id de la cita que trae un aviso (el cuerpo es la cita, como la da GET /api/agenda/).
// null si no se entiende.
export function koiboxWebhookAppointmentId(body: unknown): number | null {
  if (!body || typeof body !== "object") return null;
  const id = (body as { id?: unknown }).id;
  return typeof id === "number" && Number.isInteger(id) && id > 0 ? id : null;
}
