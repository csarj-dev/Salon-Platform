// Escribe en Koibox las citas de la web y sus cambios, y guarda en nuestra cita el resultado
// (koibox_account, koibox_appointment_id, koibox_synced_at y, si falla, koibox_error).
// Solo se usa con booking.availability = "koibox": entonces Koibox es quien manda en la agenda.
import { and, asc, eq, getTableName, gt, inArray, isNotNull, or, sql } from "drizzle-orm";
import { DateTime } from "luxon";
import { db } from "../db";
import {
  appointment, appointmentService, client, depositCredit, koiboxServiceMap, payment, service, staff,
} from "../db/schema";
import { giveDepositsBack } from "./deposit-credits";
import { expireOverdueDeposits } from "./deposit-db";
import { findWebAppointment, koiboxPatchFor, type MovedBy, toKoiboxAppointment, type WebChange } from "./koibox/booking";
import { koiboxCardState } from "./koibox/card-state";
import { findOrCreateClient, type KoiboxApi } from "./koibox/client";
import { refId, type KoiboxAppointment } from "./koibox/types";
import { getKoiboxClient } from "./koibox/driver";
import { KOIBOX_OWN_LIMIT, KoiboxError, RateLimiter } from "./koibox/limits";
import { hasSeveralCollectors, resolveCollector, salonCollectors } from "./collectors";
import { paymentNotes, type PaymentNotes } from "./koibox/payment-notes";
import { koiboxWorkFor } from "./koibox/pending";
import { freesSlot, tagIdsFrom } from "./koibox/statuses";
import { resolveKoiboxTargets } from "./koibox/routing";
import type { SalonConfig } from "./salon-config";

// ¿Las citas de la web se apuntan en Koibox? Va unido a sacar los huecos de Koibox:
// si Koibox manda en la agenda, manda para leer y para escribir.
export function writesToKoibox(config: Pick<SalonConfig, "booking">): boolean {
  return config.booking.availability === "koibox";
}

// Cliente de Koibox de cada cuenta. En los tests se pasa uno con el Koibox de mentira.
export type KoiboxApiFor = (account: string) => KoiboxApi;

export function koiboxApiFor(config: Pick<SalonConfig, "koibox">): KoiboxApiFor {
  return (account) => getKoiboxClient(account, config.koibox);
}

// Para las páginas y acciones del panel: una cola propia (no esperan detrás de la
// sincronización) y un tiempo máximo, para no dejar la página esperando si Koibox no
// responde. Koibox limita a 60 peticiones/minuto POR IP: una sola cola para todas las
// cuentas, con margen para que quepa la sincronización a la vez (limits.ts explica el reparto).
export function koiboxPanelApiFor(
  config: Pick<SalonConfig, "koibox">,
  opts: { limit?: number; timeoutMs?: number; maxRetries?: number } = {},
): KoiboxApiFor {
  const limiter = new RateLimiter(opts.limit ?? KOIBOX_OWN_LIMIT);
  const clients = new Map<string, KoiboxApi>();
  return (account) => {
    let api = clients.get(account);
    if (!api) {
      api = getKoiboxClient(account, config.koibox, process.env, {
        limiter,
        timeoutMs: opts.timeoutMs ?? 8_000,
        maxRetries: opts.maxRetries ?? 1,
      });
      clients.set(account, api);
    }
    return api;
  };
}

export type PushResult =
  | { ok: true; account: string; koiboxAppointmentId: number; reused: boolean }
  // "rejected": Koibox dijo que no (o faltan enlaces): seguro que allí no se creó nada.
  //   `taken`: Koibox la rechazó y esa hora ya está ocupada allí (lo hemos mirado: Koibox no dice
  //   el motivo de forma fiable). Si la rechazó por otra cosa, `taken` es false.
  // "unknown": se cortó al crear la cita: puede que sí se creara. No se repite a ciegas.
  | { ok: false; outcome: "rejected"; taken: boolean; message: string }
  | { ok: false; outcome: "unknown"; message: string };

const MAX_ERROR = 500; // lo que admite la columna koibox_error

const errorText = (error: unknown) =>
  (error instanceof Error ? error.message : String(error)).slice(0, MAX_ERROR);

// Un fallo al crear la cita del que no sabemos si llegó a Koibox
function mayHaveArrived(error: unknown): boolean {
  if (!(error instanceof KoiboxError)) return true; // fallo raro: mejor no dar nada por hecho
  return error.code === "network" || error.code === "server_error" || error.code === "invalid_response";
}

// Lo que deben contar en Koibox los pagos de una cita: cobros con tarjeta (y devoluciones),
// depósitos guardados con los que se pagó y los que se guardaron de ella
export async function loadPaymentNotes(appointmentId: number, config: SalonConfig): Promise<PaymentNotes> {
  const [appt] = await db
    .select({ depositPaidAt: appointment.depositPaidAt })
    .from(appointment)
    .where(eq(appointment.id, appointmentId));
  const [cards, usedSaved, savedFrom] = await Promise.all([
    db
      .select({
        amountCents: payment.amountCents,
        orderCode: payment.orderCode,
        collector: payment.collector,
        environment: payment.environment,
        refundedAt: payment.refundedAt,
      })
      .from(payment)
      .where(and(eq(payment.appointmentId, appointmentId), inArray(payment.status, ["paid", "refunded"])))
      .orderBy(asc(payment.id)),
    db
      .select({ amountCents: depositCredit.amountCents, sourceAppointmentId: depositCredit.sourceAppointmentId })
      .from(depositCredit)
      .where(eq(depositCredit.usedAppointmentId, appointmentId))
      .orderBy(asc(depositCredit.id)),
    db
      .select({ amountCents: depositCredit.amountCents, expiresAt: depositCredit.expiresAt, origin: depositCredit.origin })
      .from(depositCredit)
      .where(eq(depositCredit.sourceAppointmentId, appointmentId))
      .orderBy(asc(depositCredit.id)),
  ]);
  const { byId } = salonCollectors(config);
  return paymentNotes(
    {
      depositPaid: appt?.depositPaidAt != null,
      cards: cards.map((c) => ({
        amountCents: c.amountCents,
        orderCode: c.orderCode,
        collectorLabel: byId.get(c.collector)?.label ?? c.collector,
        test: c.environment === "test",
        refundedAt: c.refundedAt,
      })),
      usedSaved,
      savedFrom,
    },
    config.currency,
    config.timezone,
  );
}

// Último cambio en los pagos de la cita (para saber si a Koibox le falta algo): cobro o devolución
// con tarjeta, o depósito guardado de ella.
// Ojo: en un select de una sola tabla, drizzle escribe las columnas sin el nombre de su tabla, y
// dentro de las subconsultas "id" sería el del pago. Por eso la cita va escrita entera, a mano.
const apptId = sql.raw(`"${getTableName(appointment)}"."id"`);
const paymentsChangedAt = sql<Date | null>`greatest(
  (select max(greatest(${payment.notifiedAt}, ${payment.refundedAt})) from ${payment}
    where ${payment.appointmentId} = ${apptId} and ${payment.status} in ('paid', 'refunded')),
  (select max(${depositCredit.createdAt}) from ${depositCredit}
    where ${depositCredit.sourceAppointmentId} = ${apptId})
)`.mapWith(appointment.koiboxSyncedAt); // se lee como una fecha más de la cita

async function saveError(appointmentId: number, message: string) {
  await db
    .update(appointment)
    .set({ koiboxError: message.slice(0, MAX_ERROR) })
    .where(eq(appointment.id, appointmentId));
}

// Koibox rechazó la cita. ¿Es porque esa hora ya está ocupada allí? Koibox no documenta el error
// de solape (un 400 también puede ser un dato mal formado), así que se mira: otra cita activa de la
// profesional que pise esa hora y que no sea esta misma reserva. Si no se puede mirar, se da por no
// ocupada: mejor un «inténtalo otra vez» que mandar a la clienta a otra hora sin motivo.
async function slotTakenInKoibox(
  api: KoiboxApi,
  b: { ref: number; koiboxUserId: number; startsAt: Date; endsAt: Date; zone: string },
): Promise<boolean> {
  try {
    const day = DateTime.fromJSDate(b.startsAt, { zone: b.zone }).toFormat("yyyy-MM-dd");
    const items = await api.listAppointments({ from: day, to: day, userIds: [b.koiboxUserId] });
    const local = (fecha: string, hora: string) => DateTime.fromISO(`${fecha}T${hora}`, { zone: b.zone }).toMillis();
    return items.some((a) => {
      if (freesSlot(refId(a.estado ?? null)) || refId(a.user) !== b.koiboxUserId) return false;
      if (findWebAppointment([a], b.ref)) return false; // es esta misma reserva
      const start = local(a.fecha, a.hora_inicio);
      const end = a.hora_fin ? local(a.fecha, a.hora_fin) : start;
      return start < b.endsAt.getTime() && end > b.startsAt.getTime();
    });
  } catch (error) {
    console.error("[koibox] no se pudo mirar si el hueco está ocupado", error);
    return false;
  }
}

// Apunta en Koibox una cita de nuestra base: busca o crea a la clienta por móvil y crea la cita
// como Pendiente, con observaciones y etiqueta de pago si lleva depósito.
// `lookFirst`: antes de crear, mira si ya está en Koibox (para los reintentos, por si la primera
// vez sí llegó y lo que se perdió fue la respuesta).
export async function pushAppointmentToKoibox(
  appointmentId: number,
  config: SalonConfig,
  opts: {
    apiFor?: KoiboxApiFor;
    now?: Date;
    lookFirst?: boolean;
    // Cambio de hora: crea en Koibox una copia a esta hora y devuelve su id, SIN guardar nada en
    // nuestra cita (lo guarda moveAppointment cuando todo ha ido bien). No se combina con lookFirst.
    // `staffId`: la copia es para otra profesional (y quizá otra cuenta de Koibox).
    at?: { startsAt: Date; endsAt: Date; staffId?: number };
  } = {},
): Promise<PushResult> {
  const apiFor = opts.apiFor ?? koiboxApiFor(config);
  const now = opts.now ?? new Date();
  const startsAt = opts.at?.startsAt;
  const endsAt = opts.at?.endsAt;
  // Con `at` no se apunta ningún error en la cita: la cita de antes sigue bien en Koibox
  const recordError = (message: string) => (opts.at ? Promise.resolve() : saveError(appointmentId, message));

  const [row] = await db
    .select({
      id: appointment.id,
      status: appointment.status,
      startsAt: appointment.startsAt,
      endsAt: appointment.endsAt,
      clientName: appointment.clientName,
      clientEmail: appointment.clientEmail,
      depositCents: appointment.depositCents,
      depositDueAt: appointment.depositDueAt,
      koiboxAccount: appointment.koiboxAccount,
      koiboxAppointmentId: appointment.koiboxAppointmentId,
      serviceId: appointment.serviceId,
      serviceName: service.name,
      phone: client.phone,
      staffId: staff.id,
      staffName: staff.name,
      staffAccount: staff.koiboxAccount,
      staffUserId: staff.koiboxUserId,
      staffCollector: staff.collector,
    })
    .from(appointment)
    .innerJoin(service, eq(service.id, appointment.serviceId))
    // La profesional de la cita, o la de la copia si cambia de profesional
    .innerJoin(
      staff,
      opts.at?.staffId !== undefined ? eq(staff.id, opts.at.staffId) : eq(staff.id, appointment.staffId),
    )
    .innerJoin(client, eq(client.id, appointment.clientId))
    .where(eq(appointment.id, appointmentId));
  if (!row) return { ok: false, outcome: "rejected", taken: false, message: `No existe la cita ${appointmentId}` };

  // Ya está apuntada: no se crea otra
  if (!opts.at && row.koiboxAccount && row.koiboxAppointmentId !== null) {
    return { ok: true, account: row.koiboxAccount, koiboxAppointmentId: row.koiboxAppointmentId, reused: true };
  }
  if (row.status !== "booked" && row.status !== "pending_deposit") {
    return { ok: false, outcome: "rejected", taken: false, message: `La cita ${appointmentId} está ${row.status}: no se apunta en Koibox` };
  }

  // Servicios de la cita, en orden. Una cita sin líneas (p. ej. creada a mano en un test) usa su
  // servicio principal, como hasta ahora.
  const lines = await db
    .select({ serviceId: appointmentService.serviceId, name: service.name })
    .from(appointmentService)
    .innerJoin(service, eq(service.id, appointmentService.serviceId))
    .where(eq(appointmentService.appointmentId, appointmentId))
    .orderBy(asc(appointmentService.position));
  const services = lines.length > 0 ? lines : [{ serviceId: row.serviceId, name: row.serviceName }];
  const serviceIds = services.map((s) => s.serviceId);

  const links = await db.select().from(koiboxServiceMap).where(inArray(koiboxServiceMap.serviceId, serviceIds));
  const routed = resolveKoiboxTargets(
    { staffId: row.staffId, staffName: row.staffName, koiboxAccount: row.staffAccount, koiboxUserId: row.staffUserId },
    serviceIds,
    links,
    Object.keys(config.koibox.accounts),
  );
  if (!routed.ok) {
    await recordError(routed.message);
    return { ok: false, outcome: "rejected", taken: false, message: routed.message };
  }
  const { account, koiboxUserId, koiboxServiceIds } = routed.target;

  const linked = async (koiboxAppointmentId: number, reused: boolean): Promise<PushResult> => {
    if (opts.at) return { ok: true, account, koiboxAppointmentId, reused };
    await db
      .update(appointment)
      .set({ koiboxAccount: account, koiboxAppointmentId, koiboxSyncedAt: now, koiboxError: null })
      .where(eq(appointment.id, appointmentId));
    return { ok: true, account, koiboxAppointmentId, reused };
  };

  // Lo que ya se sabe de sus pagos (p. ej. pagada con un depósito guardado, o una copia al cambiar de hora)
  const payments = await loadPaymentNotes(appointmentId, config);

  let api: KoiboxApi;
  let koiboxClientId: number;
  try {
    api = apiFor(account);
    if (opts.lookFirst && !opts.at) {
      const day = DateTime.fromJSDate(row.startsAt, { zone: config.timezone }).toFormat("yyyy-MM-dd");
      const existing = findWebAppointment(
        await api.listAppointments({ from: day, to: day, userIds: [koiboxUserId] }),
        appointmentId,
      );
      if (existing) return linked(existing.id, true);
    }
    const found = await findOrCreateClient(
      api,
      { name: row.clientName, phone: row.phone, email: row.clientEmail },
      config.phoneCountryCode,
    );
    koiboxClientId = found.client.id;
  } catch (error) {
    // Hasta aquí no se ha creado ninguna cita: como mucho la ficha de la clienta, que no molesta
    const message = errorText(error);
    await recordError(message);
    return { ok: false, outcome: "rejected", taken: false, message };
  }

  let created: KoiboxAppointment;
  try {
    created = await api.createAppointment(
      toKoiboxAppointment({
        ref: row.id,
        serviceName: services.map((s) => s.name).join(" + "),
        startsAt: startsAt ?? row.startsAt,
        endsAt: endsAt ?? row.endsAt,
        zone: config.timezone,
        koiboxUserId,
        koiboxClientId,
        koiboxServiceIds,
        clientName: row.clientName,
        clientEmail: row.clientEmail,
        deposit:
          row.status === "pending_deposit" && row.depositCents !== null && row.depositDueAt !== null
            ? {
                cents: row.depositCents,
                currency: config.currency,
                dueAt: row.depositDueAt,
                // Con varias titulares, recepción ve en Koibox a quién se paga
                collector: hasSeveralCollectors(config)
                  ? resolveCollector(config, { staffCollector: row.staffCollector, koiboxAccount: row.staffAccount }).label
                  : null,
              }
            : null,
        payments,
        tagIds: tagIdsFrom(config.koibox.accounts[account]?.tags),
      }),
    );
  } catch (error) {
    const message = errorText(error);
    await recordError(message);
    if (mayHaveArrived(error)) return { ok: false, outcome: "unknown", message };
    const taken =
      error instanceof KoiboxError &&
      error.code === "bad_request" &&
      (await slotTakenInKoibox(api, {
        ref: row.id,
        koiboxUserId,
        startsAt: startsAt ?? row.startsAt,
        endsAt: endsAt ?? row.endsAt,
        zone: config.timezone,
      }));
    return { ok: false, outcome: "rejected", taken, message };
  }

  // La cita ya existe en Koibox. Si ahora falla guardar su id en nuestra base, no se puede
  // dar por rechazada (allí sí está): queda como "no se sabe" y el reintento la busca.
  try {
    return await linked(created.id, false);
  } catch (error) {
    const message = errorText(`Creada en Koibox (id ${created.id}) pero no se pudo guardar el enlace: ${errorText(error)}`);
    await recordError(message);
    return { ok: false, outcome: "unknown", message };
  }
}

export type ChangeSyncResult =
  | { ok: true; applied: boolean } // applied: false = no había nada que cambiar
  | { ok: false; message: string };

// Lleva a Koibox un cambio de la cita (depósito pagado o vencido, cancelación, cambio de hora).
// Si la cita nunca llegó a Koibox, no hay nada que hacer allí.
export async function applyKoiboxChange(
  appointmentId: number,
  change: WebChange,
  config: SalonConfig,
  opts: { apiFor?: KoiboxApiFor; now?: Date } = {},
): Promise<ChangeSyncResult> {
  const apiFor = opts.apiFor ?? koiboxApiFor(config);
  const now = opts.now ?? new Date();

  const [row] = await db
    .select({ account: appointment.koiboxAccount, koiboxId: appointment.koiboxAppointmentId })
    .from(appointment)
    .where(eq(appointment.id, appointmentId));
  if (!row?.account || row.koiboxId === null) return { ok: true, applied: false };

  try {
    // Con lo que tenga que ver con el dinero, las observaciones cuentan también sus pagos
    const withPayments = change.kind !== "deposit_expired" && change.kind !== "moved";
    const payments = withPayments ? await loadPaymentNotes(appointmentId, config) : undefined;
    const api = apiFor(row.account);
    const current = await api.getAppointment(row.koiboxId);
    // La borraron en Koibox: allí ya no ocupa nada
    const tagIds = tagIdsFrom(config.koibox.accounts[row.account]?.tags);
    const patch = current ? koiboxPatchFor(change, current, payments, tagIds) : null;
    if (patch) await api.updateAppointment(row.koiboxId, patch);
    await db
      .update(appointment)
      .set({ koiboxSyncedAt: now, koiboxError: null })
      .where(eq(appointment.id, appointmentId));
    return { ok: true, applied: patch !== null };
  } catch (error) {
    const message = `${change.kind}: ${errorText(error)}`;
    await saveError(appointmentId, message);
    return { ok: false, message };
  }
}

// Cambio de hora: anula en Koibox la cita de la hora anterior (koibox_previous_id) con la nota
// "Cambiada de hora desde la web/el panel al …" y lo vacía. Si falla, queda para el reintento.
// Está en koibox_previous_account (al cambiar de profesional puede ser otra cuenta); en citas
// antiguas esa columna está vacía y es la misma cuenta de la cita.
export async function cleanupPreviousKoibox(
  appointmentId: number,
  config: SalonConfig,
  opts: { apiFor?: KoiboxApiFor; now?: Date; by?: MovedBy } = {},
): Promise<ChangeSyncResult> {
  const apiFor = opts.apiFor ?? koiboxApiFor(config);
  const now = opts.now ?? new Date();
  const [row] = await db
    .select({
      account: appointment.koiboxAccount,
      previousAccount: appointment.koiboxPreviousAccount,
      previousId: appointment.koiboxPreviousId,
      startsAt: appointment.startsAt,
    })
    .from(appointment)
    .where(eq(appointment.id, appointmentId));
  const account = row?.previousAccount ?? row?.account;
  if (!row || !account || row.previousId === null) return { ok: true, applied: false };

  try {
    const api = apiFor(account);
    const old = await api.getAppointment(row.previousId);
    // La borraron en Koibox, o ya estaba anulada: no hay nada que hacer allí
    const patch = old
      ? koiboxPatchFor({ kind: "moved", startsAt: row.startsAt, zone: config.timezone, by: opts.by }, old)
      : null;
    if (patch) await api.updateAppointment(row.previousId, patch);
    await db
      .update(appointment)
      .set({ koiboxPreviousId: null, koiboxPreviousAccount: null, koiboxSyncedAt: now, koiboxError: null })
      .where(and(eq(appointment.id, appointmentId), eq(appointment.koiboxPreviousId, row.previousId)));
    return { ok: true, applied: patch !== null };
  } catch (error) {
    const message = `cleanup: ${errorText(error)}`;
    await saveError(appointmentId, message);
    return { ok: false, message };
  }
}

export type NewBookingResult =
  | { ok: true; synced: boolean } // synced: false = no se sabe si llegó; se reintenta más tarde
  | { ok: false; reason: "slot_taken" | "server" };

// Paso final de una reserva web cuando Koibox manda en la agenda: apuntarla allí.
// - Si Koibox la acepta, la reserva vale.
// - Si Koibox dice que no, se anula la nuestra (la clienta ve el error y elige otra hora).
// - Si no se sabe si llegó, la reserva vale: el reintento la busca en Koibox antes de crearla.
export async function pushNewWebBooking(
  appointmentId: number,
  config: SalonConfig,
  opts: { apiFor?: KoiboxApiFor; now?: Date } = {},
): Promise<NewBookingResult> {
  const now = opts.now ?? new Date();
  const pushed = await pushAppointmentToKoibox(appointmentId, config, { ...opts, now });
  if (pushed.ok) return { ok: true, synced: true };
  if (pushed.outcome === "unknown") {
    console.error(`[koibox] cita ${appointmentId}: no se sabe si llegó a Koibox (${pushed.message})`);
    return { ok: true, synced: false };
  }

  console.error(`[koibox] cita ${appointmentId}: Koibox no la aceptó (${pushed.message})`);
  await db.transaction(async (tx) => {
    // La condición sobre el estado evita pisar un cambio que haya llegado entretanto
    const undone = await tx
      .update(appointment)
      .set({ status: "cancelled", cancelledAt: now, cancelReason: "No se pudo apuntar en Koibox" })
      .where(and(eq(appointment.id, appointmentId), inArray(appointment.status, ["booked", "pending_deposit"])))
      .returning({ id: appointment.id });
    // Si la pagaba con un depósito guardado, no lo pierde: vuelve a tenerlo para la siguiente
    if (undone.length > 0) await giveDepositsBack(tx, appointmentId);
  });
  return { ok: false, reason: pushed.taken ? "slot_taken" : "server" };
}

// Para después de un cambio hecho en la web o en el panel: si el salón trabaja con Koibox,
// lo lleva allí. Nunca lanza: si falla, queda en koibox_error y lo recoge el reintento.
export async function syncKoiboxChange(
  appointmentId: number,
  change: WebChange,
  config: SalonConfig,
  opts: { apiFor?: KoiboxApiFor; now?: Date } = {},
): Promise<void> {
  if (!writesToKoibox(config)) return;
  try {
    const result = await applyKoiboxChange(appointmentId, change, config, opts);
    if (!result.ok) console.error(`[koibox] cita ${appointmentId}: ${result.message}`);
  } catch (error) {
    console.error(`[koibox] cita ${appointmentId}: no se pudo llevar el cambio a Koibox`, error);
  }
}

// Citas que tienen algo pendiente en Koibox (reintento, depósito pagado o vencido, cancelación).
// Solo mira la última semana y lo que viene: lo más antiguo ya no le importa a recepción.
export async function findPendingKoiboxWork(now: Date = new Date(), limit = 200) {
  const rows = await db
    .select({
      id: appointment.id,
      clientName: appointment.clientName,
      status: appointment.status,
      startsAt: appointment.startsAt,
      koiboxAppointmentId: appointment.koiboxAppointmentId,
      koiboxError: appointment.koiboxError,
      koiboxSyncedAt: appointment.koiboxSyncedAt,
      cancelledAt: appointment.cancelledAt,
      cancelledBy: appointment.cancelledBy,
      cancelReason: appointment.cancelReason,
      depositDueAt: appointment.depositDueAt,
      depositPaidAt: appointment.depositPaidAt,
      koiboxPreviousId: appointment.koiboxPreviousId,
      paymentsChangedAt,
    })
    .from(appointment)
    .where(
      and(
        or(isNotNull(appointment.koiboxAppointmentId), isNotNull(appointment.koiboxError)),
        gt(appointment.startsAt, new Date(now.getTime() - 7 * 24 * 3_600_000)),
      ),
    )
    .orderBy(asc(appointment.startsAt))
    .limit(limit);

  return rows.flatMap((r) => {
    const work = koiboxWorkFor(r, now);
    return work ? [{ id: r.id, clientName: r.clientName, startsAt: r.startsAt, lastError: r.koiboxError, work }] : [];
  });
}

export type PendingSyncSummary = {
  disabled?: true; // el salón no trabaja con Koibox
  expired: number; // depósitos vencidos en esta pasada
  checked: number;
  fixed: number;
  failed: { id: number; message: string }[];
};

// Pone Koibox al día: vence los depósitos que tocan y reintenta todo lo pendiente.
// La llama el cron (/api/cron/koibox) y db/koibox-sync.ts. Repetirla no hace daño.
export async function syncPendingKoibox(
  config: SalonConfig,
  opts: { apiFor?: KoiboxApiFor; now?: Date } = {},
): Promise<PendingSyncSummary> {
  if (!writesToKoibox(config)) return { disabled: true, expired: 0, checked: 0, fixed: 0, failed: [] };
  const now = opts.now ?? new Date();

  // Primero se liberan los depósitos vencidos: así salen abajo como "anular en Koibox"
  const expired = await expireOverdueDeposits(now);
  const pending = await findPendingKoiboxWork(now);
  const summary: PendingSyncSummary = { expired, checked: pending.length, fixed: 0, failed: [] };

  // Una detrás de otra: son pocas y así no se pasa del límite de llamadas de Koibox
  for (const item of pending) {
    const result =
      item.work.kind === "push"
        ? await pushAppointmentToKoibox(item.id, config, { ...opts, now, lookFirst: true })
        : item.work.kind === "cleanup"
          ? await cleanupPreviousKoibox(item.id, config, { ...opts, now })
          : await applyKoiboxChange(item.id, item.work.change, config, { ...opts, now });
    if (result.ok) summary.fixed++;
    else summary.failed.push({ id: item.id, message: result.message });
  }
  return summary;
}

export type RetryResult = { ok: true; done: boolean } | { ok: false; message: string };

// El botón "Reintentar" de una cita en el panel. Decide aquí qué hace falta (la misma regla que el
// reintento automático), sin fiarse de lo que diga el navegador. null = no existe esa cita.
// "missing" (activa y nunca apuntada) también se intenta apuntar, buscando antes para no duplicar.
export async function retryKoiboxSync(
  appointmentId: number,
  config: SalonConfig,
  opts: { apiFor?: KoiboxApiFor; now?: Date } = {},
): Promise<RetryResult | null> {
  const now = opts.now ?? new Date();
  const [row] = await db
    .select({
      status: appointment.status,
      startsAt: appointment.startsAt,
      koiboxAccount: appointment.koiboxAccount,
      koiboxAppointmentId: appointment.koiboxAppointmentId,
      koiboxError: appointment.koiboxError,
      koiboxSyncedAt: appointment.koiboxSyncedAt,
      cancelledAt: appointment.cancelledAt,
      cancelledBy: appointment.cancelledBy,
      cancelReason: appointment.cancelReason,
      depositDueAt: appointment.depositDueAt,
      depositPaidAt: appointment.depositPaidAt,
      koiboxPreviousId: appointment.koiboxPreviousId,
      paymentsChangedAt,
    })
    .from(appointment)
    .where(eq(appointment.id, appointmentId));
  if (!row) return null;

  const state = koiboxCardState(row, now);
  if (!state || state.kind === "synced") return { ok: true, done: false };

  const result =
    state.kind === "missing" || state.work.kind === "push"
      ? await pushAppointmentToKoibox(appointmentId, config, { ...opts, now, lookFirst: true })
      : state.work.kind === "cleanup"
        ? await cleanupPreviousKoibox(appointmentId, config, { ...opts, now })
        : await applyKoiboxChange(appointmentId, state.work.change, config, { ...opts, now });
  return result.ok ? { ok: true, done: true } : { ok: false, message: result.message };
}