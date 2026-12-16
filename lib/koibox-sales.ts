// Cuadre con Koibox: lee las ventas de las citas con pago web y apunta en cada pago si ya está
// como venta «Online» en Koibox (o si a una devolución le falta su rectificativa).
// Solo lee: Koibox no deja crear ventas por la API. Lo llama el cron (/api/cron/koibox) y el botón
// «Comprobar ahora» de la pantalla de reservas web.
import { and, asc, eq, gte, inArray, isNotNull, lte } from "drizzle-orm";
import { db } from "../db";
import { appointment, payment } from "../db/schema";
import { koiboxApiFor, writesToKoibox, type KoiboxApiFor } from "./koibox-sync";
import { checkSales, saleSettled, type SaleCheck } from "./koibox/sales";
import type { KoiboxSale } from "./koibox/types";
import type { SalonConfig } from "./salon-config";

const DAY = 24 * 3_600_000;
export const SALES_LOOKBACK_DAYS = 31; // citas de hasta un mes atrás
const BATCH = 20; // citas por petición (cita__id__in)

export type SalesCheckSummary = {
  disabled?: true; // el salón no trabaja con Koibox
  checked: number; // pagos mirados
  settled: number; // de ellos, ya cuadrados
  failed: { account: string; message: string }[];
};

// Mira los pagos con tarjeta (cobrados o devueltos) de citas que ya han empezado y están en
// Koibox, y que aún no están cuadrados. `onlyAppointmentIds`: solo esas citas (p. ej. una pantalla).
export async function checkKoiboxSales(
  config: SalonConfig,
  opts: { apiFor?: KoiboxApiFor; now?: Date; onlyAppointmentIds?: number[] } = {},
): Promise<SalesCheckSummary> {
  if (!writesToKoibox(config)) return { disabled: true, checked: 0, settled: 0, failed: [] };
  const now = opts.now ?? new Date();
  const apiFor = opts.apiFor ?? koiboxApiFor(config);

  const rows = await db
    .select({
      paymentId: payment.id,
      status: payment.status,
      amountCents: payment.amountCents,
      check: payment.koiboxCheck,
      account: appointment.koiboxAccount,
      koiboxId: appointment.koiboxAppointmentId,
    })
    .from(payment)
    .innerJoin(appointment, eq(appointment.id, payment.appointmentId))
    .where(
      and(
        inArray(payment.status, ["paid", "refunded"]),
        isNotNull(appointment.koiboxAccount),
        isNotNull(appointment.koiboxAppointmentId),
        // La venta se hace en caja, el día de la cita: antes no hay nada que mirar
        lte(appointment.startsAt, now),
        gte(appointment.startsAt, new Date(now.getTime() - SALES_LOOKBACK_DAYS * DAY)),
        opts.onlyAppointmentIds ? inArray(appointment.id, opts.onlyAppointmentIds) : undefined,
      ),
    )
    .orderBy(asc(payment.id));
  const pending = rows.filter((r) => !saleSettled(r.check as SaleCheck | null, r.status === "refunded"));

  const summary: SalesCheckSummary = { checked: 0, settled: 0, failed: [] };
  const byAccount = new Map<string, typeof pending>();
  for (const r of pending) {
    if (!r.account || r.koiboxId === null) continue;
    byAccount.set(r.account, [...(byAccount.get(r.account) ?? []), r]);
  }

  // Una cuenta detrás de otra y de 20 en 20 citas: pocas llamadas, dentro del límite de Koibox
  for (const [account, list] of byAccount) {
    const citaIds = [...new Set(list.map((r) => r.koiboxId as number))];
    const sales = new Map<number, KoiboxSale[]>();
    try {
      const api = apiFor(account);
      for (let i = 0; i < citaIds.length; i += BATCH) {
        for (const s of await api.listSales(citaIds.slice(i, i + BATCH))) {
          if (s.cita == null) continue;
          sales.set(s.cita, [...(sales.get(s.cita) ?? []), s]);
        }
      }
    } catch (error) {
      summary.failed.push({ account, message: error instanceof Error ? error.message : String(error) });
      continue;
    }
    for (const r of list) {
      const result = checkSales(
        { amountCents: r.amountCents, refunded: r.status === "refunded" },
        sales.get(r.koiboxId as number) ?? [],
      );
      await db
        .update(payment)
        .set({ koiboxCheck: result.check, koiboxCheckedAt: now, koiboxSaleId: result.saleId })
        .where(eq(payment.id, r.paymentId));
      summary.checked++;
      if (saleSettled(result.check, r.status === "refunded")) summary.settled++;
    }
  }
  return summary;
}