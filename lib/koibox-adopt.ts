// «Gestionar desde la app»: traer a nuestra base una cita que se creó directamente en Koibox, para
// gestionarla desde el panel como las demás (moverla, cancelarla, recordatorios...).
// La cita de Koibox no se toca: la nuestra queda enlazada a ella por su id (no se crea otra allí),
// y desde ahí la vigilan el reintento y la lectura de cambios (lib/koibox-changes.ts).
// Sin correo a la clienta: la apuntó recepción y ya lo sabe (decisión del 1-dic).
import { and, eq, inArray, isNotNull, or } from "drizzle-orm";
import { DateTime } from "luxon";
import { db } from "../db";
import { appointment, client, koiboxServiceMap, location, locationService, staff } from "../db/schema";
import { isSlotConflict, pgErrorCode } from "./booking";
import { phoneSchema } from "./booking-schema";
import { koiboxClientPhone, koiboxServiceIds } from "./koibox/adopt-parse";
import { phoneVariants } from "./koibox/phone";
import { insertAppointment, resolveServices, upsertClient } from "./appointment-create";
import { koiboxApiFor, type KoiboxApiFor } from "./koibox-sync";
import { freesSlot } from "./koibox/statuses";
import { refId, refText } from "./koibox/types";
import type { SalonConfig } from "./salon-config";

// De las citas de Koibox de una cuenta, cuáles ya son nuestras (enlazadas, o la de la hora anterior
// de un cambio de hora que aún no se ha limpiado). Las demás son «solo de Koibox».
export async function linkedKoiboxIds(account: string, ids: number[]): Promise<Set<number>> {
  if (ids.length === 0) return new Set();
  const rows = await db
    .select({ id: appointment.koiboxAppointmentId, previous: appointment.koiboxPreviousId })
    .from(appointment)
    .where(
      or(
        and(eq(appointment.koiboxAccount, account), inArray(appointment.koiboxAppointmentId, ids)),
        and(isNotNull(appointment.koiboxPreviousId), inArray(appointment.koiboxPreviousId, ids)),
      ),
    );
  return new Set(rows.flatMap((r) => [r.id, r.previous]).filter((x): x is number => x !== null));
}

export type KoiboxAdoptPreview = {
  account: string;
  koiboxAppointmentId: number;
  startsAt: Date;
  endsAt: Date;
  title: string;
  clientName: string;
  phone: string | null; // null: Koibox no tiene un móvil que valga (hay que escribirlo)
  email: string | null;
  staff: { id: number; name: string } | null; // null: la usuaria de Koibox no está enlazada
  services: { koiboxId: number; name: string | null; serviceId: number | null }[]; // serviceId null: sin enlazar
  // already: ya es nuestra (cita #id) · gone: anulada o borrada en Koibox
  already: number | null;
  gone: boolean;
};

// Lo que dice Koibox de una cita y cómo encaja con la app (para el panel, antes de traerla)
export async function previewKoiboxAppointment(
  account: string,
  koiboxAppointmentId: number,
  config: SalonConfig,
  opts: { apiFor?: KoiboxApiFor } = {},
): Promise<KoiboxAdoptPreview | null> {
  const apiFor = opts.apiFor ?? koiboxApiFor(config);
  const a = await apiFor(account).getAppointment(koiboxAppointmentId);
  if (!a) return null;

  const local = (hora: string) => DateTime.fromISO(`${a.fecha}T${hora}`, { zone: config.timezone });
  const start = local(a.hora_inicio);
  const end = a.hora_fin ? local(a.hora_fin) : start;
  const koiboxUser = refId(a.user);
  const services = koiboxServiceIds(a);

  const [member, mapped, [ours]] = await Promise.all([
    koiboxUser === null
      ? Promise.resolve([])
      : db
          .select({ id: staff.id, name: staff.name })
          .from(staff)
          .where(and(eq(staff.koiboxAccount, account), eq(staff.koiboxUserId, koiboxUser))),
    services.length === 0
      ? Promise.resolve([])
      : db
          .select({ serviceId: koiboxServiceMap.serviceId, koiboxId: koiboxServiceMap.koiboxServiceId })
          .from(koiboxServiceMap)
          .where(and(eq(koiboxServiceMap.account, account), inArray(koiboxServiceMap.koiboxServiceId, services.map((s) => s.id)))),
    db
      .select({ id: appointment.id })
      .from(appointment)
      .where(and(eq(appointment.koiboxAccount, account), eq(appointment.koiboxAppointmentId, koiboxAppointmentId))),
  ]);

  const c = a.cliente;
  const email = c && typeof c === "object" && c.email ? c.email.trim() || null : null;
  return {
    account,
    koiboxAppointmentId,
    startsAt: start.toJSDate(),
    endsAt: end.toJSDate(),
    title: a.titulo,
    clientName: refText(c ?? null) ?? "",
    phone: koiboxClientPhone(c, config.phoneCountryCode),
    email,
    staff: member[0] ?? null,
    services: services.map((s) => ({ koiboxId: s.id, name: s.name, serviceId: mapped.find((m) => m.koiboxId === s.id)?.serviceId ?? null })),
    already: ours?.id ?? null,
    gone: freesSlot(refId(a.estado ?? null)),
  };
}

export type AdoptResult =
  | { ok: true; appointmentId: number; already: boolean }
  | {
      ok: false;
      reason:
        | "not_found" // ya no existe en Koibox
        | "gone" // anulada en Koibox
        | "staff_unlinked" // la profesional de Koibox no está enlazada
        | "service_unlinked" // algún servicio no está enlazado (serviceNames)
        | "service_mismatch" // el local no lo ofrece o la profesional no lo hace (serviceNames)
        | "location_unknown" // no sabemos en qué local es
        | "phone_needed" // Koibox no tiene un móvil válido y no se escribió ninguno
        | "no_name" // Koibox no dice el nombre de la clienta
        | "slot_taken"; // aquí ya hay otra cita a esa hora con esa profesional
      serviceNames?: string[];
    };

// El local de la cita: el de la cuenta si trabaja en uno solo; si no, el único que ofrece sus servicios
async function locationFor(account: string, serviceIds: number[], config: SalonConfig): Promise<number | null> {
  const slugs = config.koibox.accounts[account]?.locations ?? [];
  if (slugs.length === 1) {
    const [l] = await db.select({ id: location.id }).from(location).where(eq(location.slug, slugs[0]));
    if (l) return l.id;
  }
  const offered = await db
    .select({ locationId: locationService.locationId, serviceId: locationService.serviceId })
    .from(locationService)
    .where(inArray(locationService.serviceId, serviceIds));
  const all = [...new Set(offered.map((o) => o.locationId))].filter((id) =>
    serviceIds.every((s) => offered.some((o) => o.locationId === id && o.serviceId === s)),
  );
  return all.length === 1 ? all[0] : null;
}

// Trae la cita de Koibox a nuestra base, enlazada a ella. `phone`: el que escribió recepción si
// Koibox no tenía uno. Repetirlo no la duplica (devuelve la que ya hay).
export async function adoptKoiboxAppointment(
  input: { account: string; koiboxAppointmentId: number; phone?: string },
  config: SalonConfig,
  opts: { apiFor?: KoiboxApiFor; now?: Date } = {},
): Promise<AdoptResult> {
  const now = opts.now ?? new Date();
  const p = await previewKoiboxAppointment(input.account, input.koiboxAppointmentId, config, opts);
  if (!p) return { ok: false, reason: "not_found" };
  if (p.already !== null) return { ok: true, appointmentId: p.already, already: true };
  if (p.gone) return { ok: false, reason: "gone" };
  if (!p.staff) return { ok: false, reason: "staff_unlinked" };
  const unlinked = p.services.filter((s) => s.serviceId === null);
  if (p.services.length === 0 || unlinked.length > 0) {
    return { ok: false, reason: "service_unlinked", serviceNames: unlinked.map((s) => s.name ?? `#${s.koiboxId}`) };
  }
  const typed = input.phone ? phoneSchema.safeParse(input.phone) : null;
  const given = typed?.success ? typed.data : p.phone;
  if (!given) return { ok: false, reason: "phone_needed" };
  // La clienta puede estar ya aquí con el mismo móvil escrito de otra forma («+34611…» y «611…»):
  // se usa el que ya tiene, para no crearla dos veces
  const variants = phoneVariants(given, config.phoneCountryCode).map((v) => v.replace(/\s/g, ""));
  const [known] = await db.select({ phone: client.phone }).from(client).where(inArray(client.phone, variants)).limit(1);
  const phone = known?.phone ?? given;
  if (!p.clientName.trim()) return { ok: false, reason: "no_name" };

  const serviceIds = p.services.map((s) => s.serviceId!);
  const locationId = await locationFor(input.account, serviceIds, config);
  if (locationId === null) return { ok: false, reason: "location_unknown" };
  const resolved = await resolveServices({ locationId, staffId: p.staff.id, serviceIds });
  if (!resolved.ok) {
    return { ok: false, reason: "service_mismatch", serviceNames: "serviceNames" in resolved ? resolved.serviceNames : [] };
  }
  // Sin hora de fin en Koibox: lo que suman sus servicios aquí
  const endsAt =
    p.endsAt > p.startsAt ? p.endsAt : new Date(p.startsAt.getTime() + resolved.durationMin * 60_000);

  try {
    const created = await db.transaction(async (tx) => {
      const { clientId, email } = await upsertClient(
        tx,
        { name: p.clientName.trim(), phone, ...(p.email ? { email: p.email } : {}) },
        { now, consent: false, phoneCountryCode: config.phoneCountryCode },
      );
      return insertAppointment(
        tx,
        {
          clientId,
          clientName: p.clientName.trim(),
          clientEmail: email,
          staffId: p.staff!.id,
          locationId,
          startsAt: p.startsAt,
          endsAt,
          priceAppliedCents: resolved.priceCents,
          source: "koibox",
          status: "booked",
          // Ya está en Koibox: queda enlazada a esa cita, al día
          koiboxAccount: input.account,
          koiboxAppointmentId: input.koiboxAppointmentId,
          koiboxSyncedAt: now,
        },
        resolved.lines,
        now,
      );
    });
    return { ok: true, appointmentId: created.id, already: false };
  } catch (error) {
    if (isSlotConflict(error)) return { ok: false, reason: "slot_taken" };
    // 23505: otra persona la trajo a la vez (índice appointment_koibox_once)
    if (pgErrorCode(error) === "23505") {
      const again = await previewKoiboxAppointment(input.account, input.koiboxAppointmentId, config, opts);
      if (again?.already) return { ok: true, appointmentId: again.already, already: true };
    }
    throw error;
  }
}
