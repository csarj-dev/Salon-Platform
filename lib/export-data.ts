// Exportación al dejar el servicio (prometida en la propuesta): clientas, citas y depósitos
// guardados que siguen pendientes, en CSV para Excel. Lo usa db/export.ts.
import { and, asc, eq, gt, isNull } from "drizzle-orm";
import { DateTime } from "luxon";
import { db } from "../db";
import { appointment, client, depositCredit, location, serviceCategory, staff } from "../db/schema";
import { joinServiceNames, serviceNamesFor } from "./appointment-services";
import { salonCollectors } from "./collectors";
import { csvMoney, toCsv } from "./csv";
import { displayPhone } from "./phone";
import type { SalonConfig } from "./salon-config";

// Estados de la cita tal como se entienden en el salón
const STATUS: Record<string, string> = {
  booked: "Confirmada",
  pending_deposit: "Esperando depósito",
  completed: "Realizada",
  no_show: "No vino",
  cancelled: "Anulada",
  expired: "Caducada (sin depósito)",
};
const SOURCE: Record<string, string> = { web: "Web", phone: "Teléfono", whatsapp: "WhatsApp", koibox: "Koibox" };
const ORIGIN: Record<string, string> = { cancelled: "Anuló a tiempo", paid_in_full: "Pagó el servicio entero" };

export type ExportFile = { name: string; rows: number; content: string };

export async function buildExport(config: SalonConfig, now: Date): Promise<ExportFile[]> {
  const when = (d: Date | null) => (d ? DateTime.fromJSDate(d, { zone: config.timezone }).toFormat("yyyy-MM-dd HH:mm") : "");
  const phone = (p: string) => displayPhone(p, config.phoneCountryCode);
  // Quién cobra, con su nombre del config («Cuenta de Amanda») en vez del id interno
  const { byId } = salonCollectors(config);
  const collector = (id: string) => byId.get(id)?.label ?? id;

  const [clients, appts, credits] = await Promise.all([
    db
      .select({ id: client.id, name: client.name, phone: client.phone, email: client.email, consentAt: client.consentAt })
      .from(client)
      .orderBy(asc(client.id)),
    db
      .select({
        id: appointment.id,
        clientId: appointment.clientId,
        clientName: appointment.clientName,
        clientEmail: appointment.clientEmail,
        startsAt: appointment.startsAt,
        endsAt: appointment.endsAt,
        status: appointment.status,
        source: appointment.source,
        staffName: staff.name,
        locationName: location.name,
        priceCents: appointment.priceAppliedCents,
        depositCents: appointment.depositCents,
        depositPaidAt: appointment.depositPaidAt,
        createdAt: appointment.createdAt,
        cancelledAt: appointment.cancelledAt,
      })
      .from(appointment)
      .innerJoin(staff, eq(staff.id, appointment.staffId))
      .innerJoin(location, eq(location.id, appointment.locationId))
      .orderBy(asc(appointment.startsAt), asc(appointment.id)),
    // Pendientes: sin usar y sin caducar
    db
      .select({
        id: depositCredit.id,
        clientId: depositCredit.clientId,
        clientName: client.name,
        clientPhone: client.phone,
        amountCents: depositCredit.amountCents,
        categoryName: serviceCategory.name,
        collector: depositCredit.collector,
        origin: depositCredit.origin,
        sourceAppointmentId: depositCredit.sourceAppointmentId,
        createdAt: depositCredit.createdAt,
        expiresAt: depositCredit.expiresAt,
      })
      .from(depositCredit)
      .innerJoin(client, eq(client.id, depositCredit.clientId))
      .leftJoin(serviceCategory, eq(serviceCategory.id, depositCredit.categoryId))
      .where(and(isNull(depositCredit.usedAt), gt(depositCredit.expiresAt, now)))
      .orderBy(asc(depositCredit.expiresAt)),
  ]);

  const names = await serviceNamesFor(
    appts.map((a) => a.id),
    { locale: config.defaultLocale, defaultLocale: config.defaultLocale },
  );

  return [
    {
      name: "clientas.csv",
      rows: clients.length,
      content: toCsv(
        ["id", "nombre", "movil", "email", "acepto_privacidad"],
        clients.map((c) => [c.id, c.name, phone(c.phone), c.email, when(c.consentAt)]),
      ),
    },
    {
      name: "citas.csv",
      rows: appts.length,
      content: toCsv(
        [
          "id", "clienta_id", "nombre_en_la_cita", "email_en_la_cita", "empieza", "termina", "estado", "origen",
          "profesional", "local", "servicios", "precio", "deposito", "deposito_pagado", "creada", "anulada",
        ],
        appts.map((a) => [
          a.id, a.clientId, a.clientName, a.clientEmail, when(a.startsAt), when(a.endsAt),
          STATUS[a.status] ?? a.status, SOURCE[a.source] ?? a.source, a.staffName, a.locationName,
          joinServiceNames(names.get(a.id) ?? []), csvMoney(a.priceCents), csvMoney(a.depositCents),
          when(a.depositPaidAt), when(a.createdAt), when(a.cancelledAt),
        ]),
      ),
    },
    {
      name: "depositos-guardados-pendientes.csv",
      rows: credits.length,
      content: toCsv(
        ["id", "clienta_id", "clienta", "movil", "importe", "categoria", "cobra", "por_que", "cita_de_origen", "guardado", "caduca"],
        credits.map((c) => [
          c.id, c.clientId, c.clientName, phone(c.clientPhone), csvMoney(c.amountCents), c.categoryName, collector(c.collector),
          ORIGIN[c.origin] ?? c.origin, c.sourceAppointmentId, when(c.createdAt), when(c.expiresAt),
        ]),
      ),
    },
  ];
}
