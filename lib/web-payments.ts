// Pagos con tarjeta de la web para la pantalla «Reservas web» (tablero E3): qué se cobró, a qué
// TPV, y si ya está apuntado en Koibox (lib/koibox-sales.ts) o marcado a mano.
import { and, asc, eq, gte, inArray, lt } from "drizzle-orm";
import { db } from "../db";
import { appointment, client, payment, service, user } from "../db/schema";
import { joinServiceNames, serviceNamesFor } from "./appointment-services";
import type { SaleCheck } from "./koibox/sales";

export type WebPaymentRow = {
  paymentId: number;
  status: "paid" | "refunded";
  amountCents: number;
  orderCode: string;
  collector: string;
  test: boolean; // TPV de pruebas
  paidAt: Date | null;
  refundedAt: Date | null;
  check: SaleCheck | null;
  checkedAt: Date | null;
  reconciledAt: Date | null;
  reconciledByName: string | null;
  appointmentId: number;
  startsAt: Date;
  clientId: number;
  clientName: string;
  clientPhone: string;
  serviceName: string;
  inKoibox: boolean; // la cita está apuntada en Koibox (sus ventas se pueden leer)
  late: boolean; // cobrado cuando la cita ya no lo esperaba y sin devolver: revisar
};

// Pagos cobrados o devueltos de las citas entre `from` (incluida) y `to` (sin incluir), por hora
// de la cita. `collector`: solo los de ese TPV.
export async function listWebPayments(
  range: { from: Date; to: Date },
  opts: { collector?: string; locale?: string; defaultLocale?: string } = {},
): Promise<WebPaymentRow[]> {
  const rows = await db
    .select({
      paymentId: payment.id,
      status: payment.status,
      amountCents: payment.amountCents,
      orderCode: payment.orderCode,
      collector: payment.collector,
      environment: payment.environment,
      paidAt: payment.notifiedAt,
      refundedAt: payment.refundedAt,
      paidLateAt: payment.paidLateAt,
      check: payment.koiboxCheck,
      checkedAt: payment.koiboxCheckedAt,
      reconciledAt: payment.reconciledAt,
      reconciledByName: user.name,
      appointmentId: appointment.id,
      startsAt: appointment.startsAt,
      clientId: appointment.clientId,
      clientName: appointment.clientName,
      clientPhone: client.phone,
      serviceName: service.name,
      koiboxId: appointment.koiboxAppointmentId,
    })
    .from(payment)
    .innerJoin(appointment, eq(appointment.id, payment.appointmentId))
    .innerJoin(service, eq(service.id, appointment.serviceId))
    .innerJoin(client, eq(client.id, appointment.clientId))
    .leftJoin(user, eq(user.id, payment.reconciledBy))
    .where(
      and(
        inArray(payment.status, ["paid", "refunded"]),
        gte(appointment.startsAt, range.from),
        lt(appointment.startsAt, range.to),
        opts.collector ? eq(payment.collector, opts.collector) : undefined,
      ),
    )
    .orderBy(asc(appointment.startsAt), asc(payment.id));

  // Con varios servicios, todos sus nombres (como en los correos)
  const names = await serviceNamesFor(
    [...new Set(rows.map((r) => r.appointmentId))],
    opts.locale && opts.defaultLocale ? { locale: opts.locale, defaultLocale: opts.defaultLocale } : undefined,
  );
  return rows.map(({ environment, koiboxId, status, check, serviceName, paidLateAt, ...r }) => {
    const list = names.get(r.appointmentId);
    return {
      ...r,
      status: status as "paid" | "refunded",
      check: check as SaleCheck | null,
      test: environment === "test",
      inKoibox: koiboxId !== null,
      late: status === "paid" && paidLateAt !== null,
      serviceName: list ? joinServiceNames(list) : serviceName,
    };
  });
}

// Marca (o desmarca) a mano como cuadrados en Koibox unos pagos cobrados o devueltos.
// Devuelve cuántos cambió.
export async function setPaymentsReconciled(
  paymentIds: number[],
  on: boolean,
  userId: string | null,
  now: Date = new Date(),
): Promise<number> {
  if (paymentIds.length === 0) return 0;
  const changed = await db
    .update(payment)
    .set(on ? { reconciledAt: now, reconciledBy: userId } : { reconciledAt: null, reconciledBy: null })
    .where(and(inArray(payment.id, paymentIds), inArray(payment.status, ["paid", "refunded"])))
    .returning({ id: payment.id });
  return changed.length;
}