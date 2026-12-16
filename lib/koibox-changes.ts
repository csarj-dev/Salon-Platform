// Cambios hechos en Koibox en citas que se reservaron por la web (o se crearon en el panel):
// recepción las anula o las cambia de hora (o de profesional) allí. Se leen de Koibox y se aplican
// en nuestra base, para que la web y el panel digan lo mismo que Koibox.
// - Anulada allí: se anula aquí y el hueco vuelve a la web. El dinero no se toca (si tenía el
//   depósito pagado, el equipo decide en el panel) y no se manda correo.
// - Cambiada de hora allí: se cambia aquí (la hora vieja se libera en la web, el recordatorio sale
//   con la hora buena) y se le manda a la clienta «Tu cita ha cambiado» (decisión del 1-dic).
// - Marcada allí como «realizada» o «perdida» (no vino): se marca aquí igual. Sin correo y sin tocar
//   el dinero. Se mira también en las que terminaron hace poco (FINISHED_LOOKBACK_MS), que es cuando
//   recepción lo marca; en esas no se aplica nada más (ni anulaciones ni cambios de hora).
import { and, desc, eq, gt, inArray, isNotNull, isNull, notExists } from "drizzle-orm";
import { DateTime } from "luxon";
import { db } from "../db";
import { appointment, client, depositCredit, emailLog, payment, service, staff } from "../db/schema";
import { isSlotConflict } from "./booking";
import { koiboxApiFor, writesToKoibox, type KoiboxApiFor } from "./koibox-sync";
import { koiboxMoveFor, koiboxMoveKind } from "./koibox/changes";
import { finishedStatusFor, freesSlot } from "./koibox/statuses";
import { refId, type KoiboxAppointment } from "./koibox/types";
import type { SalonConfig } from "./salon-config";

// Motivo que queda en la cita (el panel lo enseña como «Anulada en Koibox»)
export const KOIBOX_CANCEL_REASON = "Anulada en Koibox";

// Hasta cuánto después de terminar se mira si en Koibox la marcaron como realizada o «no vino»
export const FINISHED_LOOKBACK_MS = 2 * 86_400_000;

// Nuestra cita, como se compara con la de Koibox
type LinkedRow = {
  id: number;
  account: string | null;
  koiboxAppointmentId: number | null;
  startsAt: Date;
  endsAt: Date;
  staffId: number;
  clientName: string;
};

export type KoiboxChange = {
  id: number; // nuestra cita
  account: string;
  koiboxAppointmentId: number;
  startsAt: Date; // la hora que tenía aquí
  clientName: string;
};

export type KoiboxMove = KoiboxChange & { to: { startsAt: Date; endsAt: Date; staffId: number } };

export type KoiboxFinish = KoiboxChange & { status: "completed" | "no_show" };

export type KoiboxChangesSummary = {
  checked: number; // citas enlazadas que se miraron (las que no han terminado y las recién terminadas)
  cancelled: KoiboxChange[]; // anuladas (o borradas) en Koibox
  moved: KoiboxMove[]; // cambiadas de hora o de profesional en Koibox
  finished: KoiboxFinish[]; // marcadas en Koibox como realizadas o «no vino»
  // cuentas que no se pudieron leer, o cambios que no se pudieron aplicar (p. ej. la hora nueva
  // choca aquí con otra cita)
  failed: { account: string; id?: number; message: string }[];
};

// Marca en nuestra base que la anularon en Koibox. Solo si sigue en pie y enlazada a esa misma
// cita de Koibox (si entretanto se cambió de hora o se canceló aquí, no se toca).
// `koiboxSyncedAt`: allí ya está anulada, no hay nada que llevar.
export async function applyKoiboxCancellation(
  appointmentId: number,
  koiboxAppointmentId: number,
  now: Date = new Date(),
): Promise<boolean> {
  const updated = await db
    .update(appointment)
    .set({
      status: "cancelled",
      cancelledAt: now,
      cancelledBy: null,
      cancelReason: KOIBOX_CANCEL_REASON,
      cancelledInKoiboxAt: now,
      koiboxSyncedAt: now,
      koiboxError: null,
    })
    .where(
      and(
        eq(appointment.id, appointmentId),
        inArray(appointment.status, ["booked", "pending_deposit"]),
        eq(appointment.koiboxAppointmentId, koiboxAppointmentId),
      ),
    )
    .returning({ id: appointment.id });
  return updated.length > 0;
}

// La marcaron en Koibox como realizada o «perdida» (no vino): igual aquí. Mismas condiciones que al anular.
export async function applyKoiboxFinish(
  appointmentId: number,
  koiboxAppointmentId: number,
  status: "completed" | "no_show",
  now: Date = new Date(),
): Promise<boolean> {
  const updated = await db
    .update(appointment)
    .set({ status, statusFromKoiboxAt: now, koiboxSyncedAt: now, koiboxError: null })
    .where(
      and(
        eq(appointment.id, appointmentId),
        inArray(appointment.status, ["booked", "pending_deposit"]),
        eq(appointment.koiboxAppointmentId, koiboxAppointmentId),
      ),
    )
    .returning({ id: appointment.id });
  return updated.length > 0;
}

export type MoveApplyResult = { ok: true; applied: boolean } | { ok: false; reason: "slot_taken" };

// La cambiaron de hora (o de profesional) en Koibox: se cambia aquí igual. Mismas condiciones que
// al anular. Si ya salió el recordatorio de la hora vieja, se borra su rastro para que salga el de
// la nueva. "slot_taken": la hora nueva choca aquí con otra cita (no se cambia nada).
export async function applyKoiboxMove(
  appointmentId: number,
  koiboxAppointmentId: number,
  from: { startsAt: Date; endsAt?: Date; staffId?: number },
  to: { startsAt: Date; endsAt: Date; staffId: number },
  now: Date = new Date(),
): Promise<MoveApplyResult> {
  try {
    const updated = await db
      .update(appointment)
      .set({
        startsAt: to.startsAt,
        endsAt: to.endsAt,
        staffId: to.staffId,
        rescheduledAt: now,
        movedInKoiboxAt: now,
        movedInKoiboxChange: koiboxMoveKind(from, to),
        koiboxSyncedAt: now,
        koiboxError: null,
      })
      .where(
        and(
          eq(appointment.id, appointmentId),
          inArray(appointment.status, ["booked", "pending_deposit"]),
          eq(appointment.koiboxAppointmentId, koiboxAppointmentId),
          isNull(appointment.koiboxPreviousId),
        ),
      )
      .returning({ id: appointment.id });
    if (updated.length === 0) return { ok: true, applied: false };
  } catch (error) {
    if (isSlotConflict(error)) return { ok: false, reason: "slot_taken" };
    throw error;
  }
  if (to.startsAt.getTime() !== from.startsAt.getTime()) {
    await db.delete(emailLog).where(and(eq(emailLog.appointmentId, appointmentId), eq(emailLog.kind, "reminder")));
  }
  return { ok: true, applied: true };
}

type Opts = {
  apiFor?: KoiboxApiFor;
  now?: Date;
  apply?: boolean;
  // Al aplicar un cambio de hora: avisar a la clienta (el cron y el panel mandan «Tu cita ha cambiado»)
  onMoved?: (appointmentId: number) => Promise<unknown>;
};

// Nuestras profesionales enlazadas, por cuenta y usuaria de Koibox
async function staffByKoiboxUser(): Promise<(account: string, koiboxUserId: number) => number | null> {
  const rows = await db
    .select({ id: staff.id, account: staff.koiboxAccount, userId: staff.koiboxUserId })
    .from(staff)
    .where(and(isNotNull(staff.koiboxAccount), isNotNull(staff.koiboxUserId)));
  return (account, koiboxUserId) => rows.find((r) => r.account === account && r.userId === koiboxUserId)?.id ?? null;
}

// Compara una cita nuestra con cómo está en Koibox (null = ya no existe allí) y, si `apply`, lo aplica
async function reconcile(
  row: LinkedRow,
  current: KoiboxAppointment | null,
  account: string,
  config: SalonConfig,
  staffFor: (account: string, koiboxUserId: number) => number | null,
  summary: KoiboxChangesSummary,
  opts: Opts,
  now: Date,
): Promise<KoiboxCheckChange> {
  const koiboxId = row.koiboxAppointmentId!;
  const base: KoiboxChange = { id: row.id, account, koiboxAppointmentId: koiboxId, startsAt: row.startsAt, clientName: row.clientName };

  const finished = current ? finishedStatusFor(refId(current.estado ?? null)) : null;
  if (finished) {
    if (opts.apply && !(await applyKoiboxFinish(row.id, koiboxId, finished, now))) return null;
    summary.finished.push({ ...base, status: finished });
    return finished;
  }
  // Ya terminó: solo interesa si vino o no (arriba). Lo demás (anularla, moverla) ya no se aplica
  if (row.endsAt.getTime() <= now.getTime()) return null;

  if (!current || freesSlot(refId(current.estado ?? null))) {
    if (opts.apply && !(await applyKoiboxCancellation(row.id, koiboxId, now))) return null;
    summary.cancelled.push(base);
    return "cancelled";
  }

  const to = koiboxMoveFor(row, current, config.timezone, (u) => staffFor(account, u));
  if (!to) return null;
  if (opts.apply) {
    const r = await applyKoiboxMove(row.id, koiboxId, row, to, now);
    if (!r.ok) {
      summary.failed.push({ account, id: row.id, message: "La hora nueva de Koibox choca aquí con otra cita" });
      return null;
    }
    if (!r.applied) return null;
    if (opts.onMoved) await opts.onMoved(row.id);
  }
  summary.moved.push({ ...base, to });
  return "moved";
}

const linkedColumns = {
  id: appointment.id,
  account: appointment.koiboxAccount,
  koiboxAppointmentId: appointment.koiboxAppointmentId,
  startsAt: appointment.startsAt,
  endsAt: appointment.endsAt,
  staffId: appointment.staffId,
  clientName: appointment.clientName,
};

// Mira en Koibox las citas enlazadas que aún no han terminado (o terminaron hace poco), y aplica (si
// `apply`) lo que recepción cambió allí: anuladas (anulada, anulada por el usuario, eliminada, o
// borrada del todo), cambiadas de hora o de profesional, y realizadas o «no vino». Las que se cambian
// de hora aquí en este momento (koibox_previous_id) se dejan para la próxima vez.
// Lee las citas de cada cuenta entre el primer y el último día (páginas de 50); las que no salen
// (movidas a otro día fuera de ese tramo, o borradas) se leen una a una.
export async function findKoiboxChanges(config: SalonConfig, opts: Opts = {}): Promise<KoiboxChangesSummary> {
  const summary: KoiboxChangesSummary = { checked: 0, cancelled: [], moved: [], finished: [], failed: [] };
  if (!writesToKoibox(config)) return summary;
  const apiFor = opts.apiFor ?? koiboxApiFor(config);
  const now = opts.now ?? new Date();

  const rows: LinkedRow[] = await db
    .select(linkedColumns)
    .from(appointment)
    .where(
      and(
        inArray(appointment.status, ["booked", "pending_deposit"]),
        isNotNull(appointment.koiboxAccount),
        isNotNull(appointment.koiboxAppointmentId),
        isNull(appointment.koiboxPreviousId),
        gt(appointment.endsAt, new Date(now.getTime() - FINISHED_LOOKBACK_MS)),
      ),
    );
  summary.checked = rows.length;
  if (rows.length === 0) return summary;
  const staffFor = await staffByKoiboxUser();

  const byAccount = new Map<string, LinkedRow[]>();
  for (const r of rows) {
    if (!r.account || r.koiboxAppointmentId === null) continue;
    byAccount.set(r.account, [...(byAccount.get(r.account) ?? []), r]);
  }

  const day = (d: Date) => DateTime.fromJSDate(d, { zone: config.timezone }).toFormat("yyyy-MM-dd");
  for (const [account, list] of byAccount) {
    const api = apiFor(account);
    let found: Map<number, KoiboxAppointment>;
    try {
      const times = list.map((r) => r.startsAt.getTime());
      const items = await api.listAppointments({
        from: day(new Date(Math.min(...times))),
        to: day(new Date(Math.max(...times))),
      });
      found = new Map(items.map((a) => [a.id, a]));
    } catch (error) {
      summary.failed.push({ account, message: error instanceof Error ? error.message : String(error) });
      continue;
    }
    for (const r of list) {
      try {
        // Fuera de la lista: se movió a otro día, o la borraron. Se lee sola (null = ya no existe)
        const current = found.get(r.koiboxAppointmentId!) ?? (await api.getAppointment(r.koiboxAppointmentId!));
        await reconcile(r, current, account, config, staffFor, summary, opts, now);
      } catch (error) {
        summary.failed.push({ account, id: r.id, message: error instanceof Error ? error.message : String(error) });
      }
    }
  }
  return summary;
}

// Lo que se encontró en Koibox (null: igual que aquí)
export type KoiboxCheckChange = "cancelled" | "moved" | "completed" | "no_show" | null;

export type KoiboxCheckResult =
  | { ok: true; change: KoiboxCheckChange }
  | { ok: false; reason: "not_found" | "not_linked" | "not_active" | "koibox" | "slot_taken"; message?: string };

// Lo mismo para una sola cita (botón «Comprobar en Koibox» del panel)
export async function checkKoiboxAppointment(
  appointmentId: number,
  config: SalonConfig,
  opts: Omit<Opts, "apply"> = {},
): Promise<KoiboxCheckResult> {
  const [row] = await db
    .select({ ...linkedColumns, status: appointment.status, previousId: appointment.koiboxPreviousId })
    .from(appointment)
    .where(eq(appointment.id, appointmentId));
  if (!row) return { ok: false, reason: "not_found" };
  if (!row.account || row.koiboxAppointmentId === null) return { ok: false, reason: "not_linked" };
  if ((row.status !== "booked" && row.status !== "pending_deposit") || row.previousId !== null) {
    return { ok: false, reason: "not_active" };
  }

  const summary: KoiboxChangesSummary = { checked: 1, cancelled: [], moved: [], finished: [], failed: [] };
  try {
    const apiFor = opts.apiFor ?? koiboxApiFor(config);
    const current = await apiFor(row.account).getAppointment(row.koiboxAppointmentId);
    const staffFor = await staffByKoiboxUser();
    const change = await reconcile(row, current, row.account, config, staffFor, summary, { ...opts, apply: true }, opts.now ?? new Date());
    if (summary.failed.length > 0) return { ok: false, reason: "slot_taken", message: summary.failed[0].message };
    return { ok: true, change };
  } catch (error) {
    return { ok: false, reason: "koibox", message: error instanceof Error ? error.message : String(error) };
  }
}

export type KoiboxCancelToDecide = {
  id: number;
  clientId: number;
  clientName: string;
  clientPhone: string;
  serviceName: string;
  startsAt: Date;
  depositCents: number;
  cancelledInKoiboxAt: Date;
};

// Anuladas en Koibox con el depósito pagado y sin decidir: ni devuelto ni guardado (Depósitos).
// Solo las de los últimos `sinceDays` días: lo más antiguo ya se habrá resuelto en caja.
export async function koiboxCancellationsToDecide(now: Date = new Date(), sinceDays = 60): Promise<KoiboxCancelToDecide[]> {
  const rows = await db
    .select({
      id: appointment.id,
      clientId: appointment.clientId,
      clientName: appointment.clientName,
      clientPhone: client.phone,
      serviceName: service.name,
      startsAt: appointment.startsAt,
      depositCents: appointment.depositCents,
      cancelledInKoiboxAt: appointment.cancelledInKoiboxAt,
    })
    .from(appointment)
    .innerJoin(client, eq(client.id, appointment.clientId))
    .innerJoin(service, eq(service.id, appointment.serviceId))
    .where(
      and(
        eq(appointment.status, "cancelled"),
        gt(appointment.cancelledInKoiboxAt, new Date(now.getTime() - sinceDays * 86_400_000)),
        isNotNull(appointment.depositPaidAt),
        isNotNull(appointment.depositCents),
        notExists(db.select({ id: depositCredit.id }).from(depositCredit).where(eq(depositCredit.sourceAppointmentId, appointment.id))),
        notExists(
          db
            .select({ id: payment.id })
            .from(payment)
            .where(and(eq(payment.appointmentId, appointment.id), eq(payment.status, "refunded"))),
        ),
      ),
    )
    .orderBy(desc(appointment.cancelledInKoiboxAt));
  return rows.map((r) => ({ ...r, depositCents: r.depositCents ?? 0, cancelledInKoiboxAt: r.cancelledInKoiboxAt ?? now }));
}
