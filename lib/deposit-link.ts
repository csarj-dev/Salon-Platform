// El enlace con el que la clienta paga el depósito: la página de su cita (con su token secreto),
// que enseña lo que toque según quién cobra (tarjeta, instrucciones o WhatsApp). Lo usan la ficha
// de la cita y Depósitos para mandárselo; el correo «Falta el depósito» lleva el mismo.
import { and, eq, inArray } from "drizzle-orm";
import { db } from "../db";
import { appointment } from "../db/schema";
import { appointmentUrl } from "./app-url";
import { isDepositOverdue } from "./deposit";
import { pickEmailLocale } from "./email/build";
import type { SalonConfig } from "./salon-config";

type LinkConfig = Pick<SalonConfig, "locales" | "defaultLocale" | "booking">;

// Sin reserva online, la página de la cita no existe: no hay enlace que mandar
export const hasAppointmentPage = (config: Pick<SalonConfig, "booking">) =>
  config.booking.channels.includes("online");

// Solo las que esperan el depósito y aún están a tiempo; el resto no sale en el Map.
// El enlace va en el idioma de la cita (si no se sabe, el del salón).
export async function depositLinks(
  appointmentIds: number[],
  config: LinkConfig,
  now: Date = new Date(),
  env: Record<string, string | undefined> = process.env,
): Promise<Map<number, string>> {
  if (appointmentIds.length === 0 || !hasAppointmentPage(config)) return new Map();
  const rows = await db
    .select({
      id: appointment.id,
      publicToken: appointment.publicToken,
      locale: appointment.locale,
      status: appointment.status,
      depositDueAt: appointment.depositDueAt,
    })
    .from(appointment)
    .where(and(inArray(appointment.id, appointmentIds), eq(appointment.status, "pending_deposit")));
  return new Map(
    rows
      .filter((r) => !isDepositOverdue(r, now))
      .map((r) => [r.id, appointmentUrl(r.publicToken, pickEmailLocale(r.locale, config), env)]),
  );
}
