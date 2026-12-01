// Anulaciones hechas en Koibox: recepción anula allí una cita que se reservó por la web.
// Se leen de Koibox y se aplican en nuestra base, para que el hueco vuelva a salir en la web y el
// panel lo sepa. El dinero no se toca: si tenía el depósito pagado, el equipo decide en el panel
// si se devuelve o se guarda. Tampoco se manda correo (si la anuló recepción, ya habló con ella).
import { and, desc, eq, gt, inArray, isNotNull, isNull, notExists } from "drizzle-orm";
import { DateTime } from "luxon";
import { db } from "../db";
import { appointment, client, depositCredit, payment, service } from "../db/schema";
import { koiboxApiFor, writesToKoibox, type KoiboxApiFor } from "./koibox-sync";
import { KOIBOX_STATUS, freesSlot } from "./koibox/statuses";
import { refId } from "./koibox/types";
import type { SalonConfig } from "./salon-config";

// Motivo que queda en la cita (el panel lo enseña como «Anulada en Koibox»)
export const KOIBOX_CANCEL_REASON = "Anulada en Koibox";

// Estados de Koibox en los que la cita ya no ocupa su hora
const FREEING = [KOIBOX_STATUS.CANCELLED, KOIBOX_STATUS.CANCELLED_BY_CLIENT, KOIBOX_STATUS.DELETED];

export type KoiboxCancellation = {
  id: number; // nuestra cita
  account: string;
  koiboxAppointmentId: number;
  startsAt: Date;
  clientName: string;
};

export type KoiboxCancellationsSummary = {
  checked: number; // citas web futuras enlazadas que se miraron
  found: KoiboxCancellation[]; // anuladas en Koibox (aplicadas en nuestra base si `apply`)
  failed: { account: string; message: string }[]; // cuentas que no se pudieron leer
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

// Mira en Koibox las citas web que aún no han terminado y están enlazadas: las anuladas allí
// (anulada, anulada por el usuario o eliminada) se anulan aquí si `apply`.
// Una lectura por cuenta (solo las anuladas, del primer al último día): poco gasto del límite.
// Las que se cambian de hora en este momento (koibox_previous_id) se dejan para la próxima vez.
export async function findKoiboxCancellations(
  config: SalonConfig,
  opts: { apiFor?: KoiboxApiFor; now?: Date; apply?: boolean } = {},
): Promise<KoiboxCancellationsSummary> {
  const summary: KoiboxCancellationsSummary = { checked: 0, found: [], failed: [] };
  if (!writesToKoibox(config)) return summary;
  const apiFor = opts.apiFor ?? koiboxApiFor(config);
  const now = opts.now ?? new Date();

  const rows = await db
    .select({
      id: appointment.id,
      account: appointment.koiboxAccount,
      koiboxAppointmentId: appointment.koiboxAppointmentId,
      startsAt: appointment.startsAt,
      clientName: appointment.clientName,
    })
    .from(appointment)
    .where(
      and(
        inArray(appointment.status, ["booked", "pending_deposit"]),
        isNotNull(appointment.koiboxAccount),
        isNotNull(appointment.koiboxAppointmentId),
        isNull(appointment.koiboxPreviousId),
        gt(appointment.endsAt, now),
      ),
    );
  summary.checked = rows.length;

  const byAccount = new Map<string, typeof rows>();
  for (const r of rows) {
    if (!r.account || r.koiboxAppointmentId === null) continue;
    byAccount.set(r.account, [...(byAccount.get(r.account) ?? []), r]);
  }

  const day = (d: Date) => DateTime.fromJSDate(d, { zone: config.timezone }).toFormat("yyyy-MM-dd");
  for (const [account, list] of byAccount) {
    try {
      const times = list.map((r) => r.startsAt.getTime());
      const freed = await apiFor(account).listAppointments({
        from: day(new Date(Math.min(...times))),
        to: day(new Date(Math.max(...times))),
        statuses: FREEING,
      });
      // Por si Koibox no aplicara el filtro de estado: se vuelve a mirar aquí
      const freedIds = new Set(freed.filter((a) => freesSlot(refId(a.estado ?? null))).map((a) => a.id));
      for (const r of list) {
        if (r.koiboxAppointmentId === null || !freedIds.has(r.koiboxAppointmentId)) continue;
        if (opts.apply && !(await applyKoiboxCancellation(r.id, r.koiboxAppointmentId, now))) continue;
        summary.found.push({
          id: r.id,
          account,
          koiboxAppointmentId: r.koiboxAppointmentId,
          startsAt: r.startsAt,
          clientName: r.clientName,
        });
      }
    } catch (error) {
      summary.failed.push({ account, message: error instanceof Error ? error.message : String(error) });
    }
  }
  return summary;
}

export type KoiboxCheckResult =
  | { ok: true; cancelled: boolean } // cancelled: estaba anulada (o borrada) en Koibox y se anuló aquí
  | { ok: false; reason: "not_found" | "not_linked" | "not_active" | "koibox"; message?: string };

// Lo mismo para una sola cita (botón «Comprobar en Koibox» del panel). También se da cuenta de
// una cita que ya no existe en Koibox (borrada del todo), que la lectura por lista no ve.
export async function checkKoiboxAppointment(
  appointmentId: number,
  config: SalonConfig,
  opts: { apiFor?: KoiboxApiFor; now?: Date } = {},
): Promise<KoiboxCheckResult> {
  const [row] = await db
    .select({
      status: appointment.status,
      account: appointment.koiboxAccount,
      koiboxAppointmentId: appointment.koiboxAppointmentId,
    })
    .from(appointment)
    .where(eq(appointment.id, appointmentId));
  if (!row) return { ok: false, reason: "not_found" };
  if (!row.account || row.koiboxAppointmentId === null) return { ok: false, reason: "not_linked" };
  if (row.status !== "booked" && row.status !== "pending_deposit") return { ok: false, reason: "not_active" };

  try {
    const apiFor = opts.apiFor ?? koiboxApiFor(config);
    const current = await apiFor(row.account).getAppointment(row.koiboxAppointmentId);
    if (current && !freesSlot(refId(current.estado ?? null))) return { ok: true, cancelled: false };
    const cancelled = await applyKoiboxCancellation(appointmentId, row.koiboxAppointmentId, opts.now ?? new Date());
    return { ok: true, cancelled };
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
