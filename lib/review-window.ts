// Cuándo se pide la valoración por correo. Lógica pura. Aparte de review-rules.ts porque aquel lo
// usa también el formulario de la clienta, y así luxon no viaja al navegador.
import { DateTime } from "luxon";

// Solo se pide por citas recientes: al activarlo (o si el planificador estuvo parado) no se
// escribe a quien vino hace semanas
export const REVIEW_ASK_MAX_DAYS = 7;
export const REVIEW_MAX_ATTEMPTS = 3;
// A qué horas del salón se puede mandar (de las 11:00 a las 20:59)
const SEND_FROM_HOUR = 11;
const SEND_UNTIL_HOUR = 21;

const DAY_MS = 86_400_000;

// Citas a las que toca pedirles la valoración: acabaron entre `from` y `to` (antes de hoy).
// null = a esta hora no se escribe a nadie.
export function reviewAskWindow(now: Date, zone: string): { from: Date; to: Date } | null {
  const local = DateTime.fromJSDate(now, { zone });
  if (local.hour < SEND_FROM_HOUR || local.hour >= SEND_UNTIL_HOUR) return null;
  return { from: new Date(now.getTime() - REVIEW_ASK_MAX_DAYS * DAY_MS), to: local.startOf("day").toJSDate() };
}
