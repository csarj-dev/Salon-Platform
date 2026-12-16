// Huecos de la reserva web cuando el salón trabaja con Koibox (booking.availability = "koibox").
// Une nuestra base (qué profesionales hacen el servicio en este local y con qué ids de Koibox)
// con los datos de Koibox (horarios, citas y bloqueos) y calcula con las funciones de siempre.
import { and, asc, eq, gt, inArray, lt, ne, notInArray, or } from "drizzle-orm";
import { DateTime } from "luxon";
import { db } from "../db";
import { appointment, koiboxServiceMap, location, staff } from "../db/schema";
import type { AvailabilityOptions } from "./availability-db";
import type { ServiceAvailability } from "./availability-service";
import { computeKoiboxAvailability, type KoiboxTeamMember } from "./koibox/availability";
import { resolveKoiboxTargets } from "./koibox/routing";
import type { KoiboxSnapshot } from "./koibox/schedule";
import type { KoiboxConfig } from "./salon-config";
import { loadServiceSet, staffDoingAll, type ServiceIds } from "./service-set";
import { dayRange } from "./working-hours";

const DAY_FORMAT = "yyyy-MM-dd";

// Koibox no responde o responde mal: no se puede mostrar ni confirmar ninguna hora
export class KoiboxUnavailableError extends Error {
  constructor(cause: unknown) {
    super(`No se pudo consultar Koibox: ${cause instanceof Error ? cause.message : String(cause)}`, { cause });
    this.name = "KoiboxUnavailableError";
  }
}

// Cómo conseguir los datos de una cuenta: con caché (calendario) o sin ella (al confirmar)
export type SnapshotLoader = (account: string, from: string, to: string) => Promise<KoiboxSnapshot>;
// Al cambiar una cita de hora: esa cita no ocupa (ni en nuestra base ni en Koibox)
export type SlotIgnore = { appointmentId: number; staffId: number; startsAt: Date; endsAt: Date };

// Profesionales que hacen los servicios en este local, enlazadas con Koibox (todos los servicios),
// y la duración total. null si algún servicio no existe o este local no lo ofrece.
export async function loadKoiboxTeam(
  locationId: number,
  services: ServiceIds, // uno o varios seguidos
  koibox: KoiboxConfig,
): Promise<{ durationMin: number; team: KoiboxTeamMember[] } | null> {
  const set = await loadServiceSet(locationId, services);
  if (!set) return null;

  const [offered] = await db.select({ slug: location.slug }).from(location).where(eq(location.id, locationId));
  if (!offered) return null;

  const doers = await staffDoingAll(set.ids);
  if (doers.length === 0) return { durationMin: set.durationMin, team: [] };

  const [members, links] = await Promise.all([
    db
      .select({ id: staff.id, name: staff.name, account: staff.koiboxAccount, userId: staff.koiboxUserId })
      .from(staff)
      .where(and(inArray(staff.id, doers), eq(staff.active, true)))
      .orderBy(asc(staff.name)),
    db.select().from(koiboxServiceMap).where(inArray(koiboxServiceMap.serviceId, set.ids)),
  ]);

  const accountIds = Object.keys(koibox.accounts);
  const team: KoiboxTeamMember[] = [];
  for (const m of members) {
    // Tiene que tener enlazados en su cuenta TODOS los servicios de la cita
    const routed = resolveKoiboxTargets(
      { staffId: m.id, staffName: m.name, koiboxAccount: m.account, koiboxUserId: m.userId },
      set.ids,
      links,
      accountIds,
    );
    if (!routed.ok) {
      // Sin enlazar no se le pueden pedir horas a Koibox: no sale en la web hasta que se enlace
      console.warn(`[koibox] ${routed.message}`);
      continue;
    }
    // La cuenta solo trabaja en sus locales (si el config los indica)
    const where = koibox.accounts[routed.target.account].locations;
    if (where && (!offered.slug || !where.includes(offered.slug))) continue;

    team.push({
      staffId: m.id,
      staffName: m.name,
      account: routed.target.account,
      koiboxUserId: routed.target.koiboxUserId,
      koiboxServiceId: routed.target.koiboxServiceIds[0], // el principal; las horas no dependen de él
    });
  }
  return { durationMin: set.durationMin, team };
}

// Citas de nuestra base que ocupan hueco (las de la web pueden no estar aún en Koibox).
// Mismo criterio que el modo local: canceladas y caducadas no ocupan; una pendiente de
// depósito, solo hasta que vence su plazo.
async function localBusy(
  staffIds: number[],
  from: string,
  to: string,
  zone: string,
  now: Date,
  ignoreAppointmentId?: number,
) {
  if (staffIds.length === 0) return [];
  const start = dayRange(from, zone).start;
  const end = dayRange(to, zone).end;
  return db
    .select({ staffId: appointment.staffId, start: appointment.startsAt, end: appointment.endsAt })
    .from(appointment)
    .where(
      and(
        inArray(appointment.staffId, staffIds),
        notInArray(appointment.status, ["cancelled", "expired"]),
        or(ne(appointment.status, "pending_deposit"), gt(appointment.depositDueAt, now)),
        lt(appointment.startsAt, end),
        gt(appointment.endsAt, start),
        ignoreAppointmentId !== undefined ? ne(appointment.id, ignoreAppointmentId) : undefined,
      ),
    );
}

// Los datos de Koibox de cada cuenta del equipo. Si una cuenta no responde, sus profesionales se
// quedan fuera (sin huecos) y las demás siguen; solo si no responde ninguna, KoiboxUnavailableError.
async function snapshotsFor(team: KoiboxTeamMember[], from: string, to: string, load: SnapshotLoader) {
  const accounts = [...new Set(team.map((m) => m.account))];
  const results = await Promise.allSettled(accounts.map((a) => load(a, from, to)));
  const snapshots: Record<string, KoiboxSnapshot> = {};
  let firstError: unknown = null;
  results.forEach((r, i) => {
    if (r.status === "fulfilled") snapshots[accounts[i]] = r.value;
    else {
      firstError ??= r.reason;
      const why = r.reason instanceof Error ? r.reason.message : String(r.reason);
      console.warn(`[koibox] la cuenta "${accounts[i]}" no respondió; sus profesionales salen sin huecos: ${why}`);
    }
  });
  if (accounts.length > 0 && Object.keys(snapshots).length === 0) throw new KoiboxUnavailableError(firstError);

  const reachable = team.filter((m) => snapshots[m.account]);
  // Enlazada con una usuaria que no tiene horario en esa cuenta: nunca tendrá huecos.
  // Suele ser un id de usuaria equivocado en db/koibox-link.ts.
  for (const m of reachable) {
    if (!snapshots[m.account].schedules.some((s) => s.user === m.koiboxUserId)) {
      console.warn(
        `[koibox] ${m.staffName} está enlazada con la usuaria ${m.koiboxUserId} de "${m.account}", que no tiene horario en Koibox (revisa el id con db/koibox-try.ts)`,
      );
    }
  }
  return { snapshots, team: reachable };
}

// Huecos de todos los días entre dos fechas (el calendario y las horas de cada día).
// Llamadas a Koibox: las de `load` por cada cuenta implicada, nada más.
export async function getKoiboxAvailabilityForRange(
  locationId: number,
  services: ServiceIds, // uno o varios seguidos
  from: string,
  to: string,
  opts: AvailabilityOptions,
  now: Date,
  koibox: KoiboxConfig,
  load: SnapshotLoader,
  ignore?: SlotIgnore,
): Promise<Map<string, ServiceAvailability>> {
  const info = await loadKoiboxTeam(locationId, services, koibox);
  if (!info || info.team.length === 0 || to < from) return new Map();

  const [{ snapshots, team }, busy] = await Promise.all([
    snapshotsFor(info.team, from, to, load),
    localBusy(info.team.map((m) => m.staffId), from, to, opts.zone, now, ignore?.appointmentId),
  ]);

  return computeKoiboxAvailability({
    team,
    snapshots,
    localBusy: busy,
    durationMin: info.durationMin,
    from,
    to,
    opts,
    now,
    ignore: ignore && { staffId: ignore.staffId, start: ignore.startsAt, end: ignore.endsAt },
  });
}

// Comprueba con datos frescos de Koibox (sin caché) que la hora sigue libre.
// Devuelve la profesional que la atiende (la elegida, o la primera libre si fue "cualquiera"),
// o null si ya no está libre. Si Koibox no responde, lanza KoiboxUnavailableError.
export async function confirmKoiboxSlot(
  locationId: number,
  services: ServiceIds, // uno o varios seguidos
  staffChoice: number | "any",
  at: Date,
  opts: AvailabilityOptions,
  now: Date,
  koibox: KoiboxConfig,
  loadFresh: SnapshotLoader,
  ignore?: SlotIgnore
): Promise<number | null> {
  const info = await loadKoiboxTeam(locationId, services, koibox);
  if (!info) return null;
  const team = staffChoice === "any" ? info.team : info.team.filter((m) => m.staffId === staffChoice);
  if (team.length === 0) return null;

  const date = DateTime.fromJSDate(at, { zone: opts.zone }).toFormat(DAY_FORMAT);
  // Con «cualquiera», si una cuenta no responde se elige entre las de las demás
  const [{ snapshots, team: reachable }, busy] = await Promise.all([
    snapshotsFor(team, date, date, loadFresh),
    localBusy(team.map((m) => m.staffId), date, date, opts.zone, now, ignore?.appointmentId),
  ]);

  const day = computeKoiboxAvailability({
    team: reachable,
    snapshots,
    localBusy: busy,
    durationMin: info.durationMin,
    from: date,
    to: date,
    opts,
    now,
    ignore: ignore && { staffId: ignore.staffId, start: ignore.startsAt, end: ignore.endsAt },
  }).get(date);
  const slot = day?.any.find((s) => s.startsAt.getTime() === at.getTime());
  return slot ? slot.staffIds[0] : null;
}