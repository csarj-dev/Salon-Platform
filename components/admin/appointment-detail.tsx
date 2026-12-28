import type { ReactNode } from "react";
import { getTranslations } from "next-intl/server";
import type { EmailStatusInfo } from "@/lib/email/email-status";
import type { KoiboxCardState } from "@/lib/koibox/card-state";
import { KOIBOX_TONE } from "@/components/admin/appointment-marks";
import { CancelButton } from "@/components/admin/cancel-button";
import { CheckKoiboxButton } from "@/components/admin/check-koibox-button";
import { CopyLinkButton } from "@/components/admin/copy-link-button";
import { KeepDepositButton } from "@/components/admin/keep-deposit-button";
import { RefundButton } from "@/components/admin/refund-button";
import { textAction } from "@/components/admin/panel-ui";
import { ResendEmailButton } from "@/components/admin/resend-email-button";
import { RetryKoiboxButton } from "@/components/admin/retry-koibox-button";
import { ValidateButton } from "@/components/admin/validate-button";
import { formatDateLong, formatDateTime, formatPrice } from "@/lib/format";
import { koiboxWorkKey } from "@/lib/koibox/card-state";
import { paymentsForAppointment } from "@/lib/payments-db";
import { depositPaidAt, depositsSavedFrom, depositsUsedBy, savedDepositExpiry } from "@/lib/deposit-credits";
import { depositLinks } from "@/lib/deposit-link";
import { loadSalonConfig } from "@/lib/salon-config";
import { cn } from "@/lib/utils";
import { buildWhatsAppLink, toWhatsAppNumber } from "@/lib/whatsapp-link";
import { Link } from "@/i18n/navigation";

export type AppointmentDetailData = {
  id: number;
  clientId?: number; // para "Ver todas sus citas"
  startsAt: Date;
  status: "booked" | "completed" | "cancelled" | "no_show" | "pending_deposit" | "expired";
  clientName: string;
  clientPhone: string;
  clientEmail?: string | null;
  serviceName: string;
  locationName: string;
  staffName: string;
  depositCents: number | null;
  depositDueAt: Date | null;
  // A quién se paga el depósito (solo si en el salón cobra más de una persona)
  collectorLabel?: string | null;
  cancelledAt?: Date | null;
  cancelReason?: string | null;
  cancelledByName?: string | null;
  // La anuló recepción en Koibox y lo leímos de allí (lib/koibox-changes.ts)
  cancelledInKoiboxAt?: Date | null;
  // La cambiaron de hora (o de profesional) en Koibox y lo leímos de allí
  movedInKoiboxAt?: Date | null;
  movedInKoiboxChange?: string | null; // qué cambió allí: "time", "staff" o "both"
  // La marcaron en Koibox como realizada o «no vino» y lo leímos de allí
  statusFromKoiboxAt?: Date | null;
  validatedByName?: string | null;
  depositTermsAcceptedAt?: Date | null; // casilla «el depósito no se devuelve» (reserva web)
  rescheduledAt?: Date | null;
  // Solo en la lista de citas: la clienta tiene email y cómo fue el último correo
  hasEmail?: boolean;
  email?: EmailStatusInfo | null;
  // Solo con Koibox: su estado allí y el nombre de la cuenta (null = no se enseña nada)
  koibox?: KoiboxCardState | null;
  koiboxAccountLabel?: string | null;
};

type Props = {
  data: AppointmentDetailData;
  locale: string;
  zone: string;
  currency: string;
  salonName: string;
  phoneCountryCode: string;
  /** Momento actual en ms, para marcar los plazos que vencen pronto */
  now: number;
  /** Mostrar los botones de gestión (solo en citas futuras o pendientes) */
  actionable: boolean;
  canValidate: boolean;
  canCancel: boolean;
  canResend?: boolean;
  canRetryKoibox?: boolean;
  /** Puede devolver pagos con tarjeta (permiso payments.refund) */
  canRefund?: boolean;
  /**
   * "columns": clienta / depósito y correo / Koibox en columnas (desplegable de la tabla).
   * "stack": todo en una columna, sin títulos (tarjeta; y el panel lateral de la agenda).
   */
  layout?: "columns" | "stack";
};

const URGENT_MS = 3 * 3_600_000;
// «Comprobar en Koibox» también en las recién pasadas (como FINISHED_LOOKBACK_MS de lib/koibox-changes.ts)
const CHECK_PAST_MS = 2 * 86_400_000;
const sectionLabel = "text-xs font-medium tracking-[0.06em] text-muted-foreground uppercase";

// La ficha de una cita: lo que se sabe de ella y lo que se puede hacer.
// No sabe dónde está: la usan la tabla de Citas, la tarjeta de Depósitos y (más adelante) la agenda.
export async function AppointmentDetail({
  data,
  locale,
  zone,
  currency,
  salonName,
  phoneCountryCode,
  now,
  actionable,
  canValidate,
  canCancel,
  canResend = false,
  canRetryKoibox = false,
  canRefund = false,
  layout = "stack",
}: Props) {
  // Pagos con tarjeta y depósitos guardados: solo las citas con depósito pueden tenerlos
  const withDeposit = data.depositCents !== null;
  const [t, tWa, tK, payments, saved, paidAt, config, usedSaved] = await Promise.all([
    getTranslations({ locale, namespace: "Admin.card" }),
    getTranslations({ locale, namespace: "Admin.whatsapp" }),
    getTranslations({ locale, namespace: "Admin.card.koibox" }),
    withDeposit ? paymentsForAppointment(data.id) : Promise.resolve([]),
    withDeposit ? depositsSavedFrom(data.id) : Promise.resolve([]),
    withDeposit ? depositPaidAt(data.id) : Promise.resolve(null),
    loadSalonConfig(),
    withDeposit ? depositsUsedBy(data.id) : Promise.resolve([]),
  ]);

  const fmt = (d: Date) => formatDateTime(d, locale, zone);
  // Hasta cuándo vale un depósito guardado: meses vista, con el año
  const day = (d: Date) => formatDateLong(d, locale, zone);
  // Falta el depósito: el enlace para pagarlo. Con él también se puede anular la cita, así que
  // solo lo ve quien gestiona citas o depósitos.
  const payLink =
    data.status === "pending_deposit" && (canCancel || canValidate)
      ? ((await depositLinks([data.id], config, new Date(now))).get(data.id) ?? null)
      : null;
  const waKey =
    data.status === "expired" ? "contactExpired" : data.status === "pending_deposit" ? "contactPending" : "contactGeneric";
  // Con un depósito guardado de esta cita sin usar, el WhatsApp le cuenta eso (como el correo)
  const savedLive = saved.filter((s) => s.usedAt === null && s.expiresAt.getTime() > now);
  const whatsappText =
    savedLive.length > 0
      ? tWa("contactSavedDeposit", {
          name: data.clientName,
          salon: salonName,
          id: data.id,
          amount: formatPrice(savedLive.reduce((sum, s) => sum + s.amountCents, 0), locale, currency),
          date: day(new Date(Math.min(...savedLive.map((s) => s.expiresAt.getTime())))),
        })
      : payLink && data.depositCents !== null && data.depositDueAt
        ? tWa("contactPayDeposit", {
            name: data.clientName,
            salon: salonName,
            id: data.id,
            service: data.serviceName,
            when: fmt(data.startsAt),
            amount: formatPrice(data.depositCents, locale, currency),
            due: fmt(data.depositDueAt),
            url: payLink,
          })
        : tWa(waKey, { name: data.clientName, salon: salonName, id: data.id, service: data.serviceName, when: fmt(data.startsAt) });
  const whatsappHref = buildWhatsAppLink(toWhatsAppNumber(data.clientPhone, phoneCountryCode), whatsappText);

  const dueSoon =
    data.status === "pending_deposit" && data.depositDueAt !== null && data.depositDueAt.getTime() - now < URGENT_MS;
  const showValidate = actionable && canValidate && data.status === "pending_deposit";
  const showCancel =
    actionable &&
    canCancel &&
    (data.status === "pending_deposit" || (data.status === "booked" && data.startsAt.getTime() > now));
  const showResend =
    canResend &&
    data.hasEmail === true &&
    (data.status === "cancelled" ||
      payLink !== null ||
      (data.status === "booked" && data.startsAt.getTime() > now));
  const showNoEmail =
    data.hasEmail === false &&
    (data.status === "booked" || data.status === "cancelled" || data.status === "pending_deposit");

  // «Guardar el depósito»: depósito pagado, sin devolver y sin nada guardado todavía, y además
  // - al cobrar en caja el servicio entero: cita ya empezada;
  // - o la anuló recepción en Koibox: el equipo decide si se le guarda (o se le devuelve)
  const savedConfig = config.booking.deposit.saved;
  const cancelledInKoibox = data.status === "cancelled" && !!data.cancelledInKoiboxAt;
  const depositUndecided =
    data.depositCents !== null && paidAt !== null && saved.length === 0 && !payments.some((p) => p.status === "refunded");
  // Sin `actionable`: este botón es justo para citas que ya han empezado (o anuladas)
  const showKeepAtTill =
    canValidate &&
    savedConfig !== undefined &&
    depositUndecided &&
    (((data.status === "booked" || data.status === "completed") && data.startsAt.getTime() <= now) || cancelledInKoibox);

  // Líneas de detalle: depósito, quién validó, cambios, cancelación, correo
  const lines: ReactNode[] = [];
  if (data.depositCents !== null) {
    lines.push(
      <p key="deposit">
        {t("deposit", { amount: formatPrice(data.depositCents, locale, currency) })}
        {data.collectorLabel ? ` · ${t("collector", { name: data.collectorLabel })}` : ""}
        {data.status === "pending_deposit" && data.depositDueAt && (
          <span className={dueSoon ? "font-medium text-danger" : undefined}>
            {" · "}
            {t("dueUntil", { date: fmt(data.depositDueAt) })}
            {dueSoon ? ` · ${t("urgent")}` : ""}
          </span>
        )}
        {data.status === "expired" && data.depositDueAt && (
          <span>
            {" · "}
            {t("expiredOn", { date: fmt(data.depositDueAt) })}
          </span>
        )}
      </p>,
    );
  }
  // Pagos con tarjeta: los cobrados y devueltos, uno por línea; los intentos fallidos, contados
  const money = (cents: number) => formatPrice(cents, locale, currency);
  const charged = payments.filter((p) => p.status === "paid" || p.status === "refunded");
  for (const p of charged) {
    const test = p.environment === "test" ? ` · ${t("payment.test")}` : "";
    lines.push(
      <p key={`payment-${p.id}`}>
        {p.status === "refunded" && p.refundedAt
          ? t("payment.refunded", { amount: money(p.amountCents), date: fmt(p.refundedAt), order: p.orderCode })
          : t("payment.paid", {
              amount: money(p.amountCents),
              date: p.notifiedAt ? fmt(p.notifiedAt) : "—",
              order: p.orderCode,
            })}
        {test}
      </p>,
    );
  }
  const failedAttempts = payments.filter((p) => p.status === "failed").length;
  if (failedAttempts > 0) lines.push(<p key="payment-failed">{t("payment.failedAttempts", { count: failedAttempts })}</p>);
  // Cobrado cuando la cita ya no lo esperaba (caducó, se anuló o se pagó dos veces): hay que mirarlo.
  // paidLateAt lo marca el aviso de Redsys; lo demás cubre los pagos de antes de esa marca.
  const paidNow = payments.filter((p) => p.status === "paid");
  if (
    paidNow.some((p) => p.paidLateAt !== null) ||
    paidNow.length > 1 ||
    (paidNow.length === 1 && (data.status === "expired" || data.status === "cancelled"))
  ) {
    lines.push(
      <p key="payment-review" className="font-medium text-danger">
        {t("payment.review")}
      </p>,
    );
  }
  // Depósitos guardados con los que se pagó esta cita
  for (const u of usedSaved) {
    lines.push(
      <p key={`paid-saved-${u.id}`}>
        {t("savedDeposit.paidWith", { amount: money(u.amountCents), id: u.sourceAppointmentId })}
      </p>,
    );
  }
  // Depósitos que se le guardaron al anular esta cita
  for (const s of saved) {
    lines.push(
      <p key={`saved-${s.id}`}>
        {s.usedAt && s.usedAppointmentId !== null
          ? t("savedDeposit.used", { amount: money(s.amountCents), id: s.usedAppointmentId })
          : s.expiresAt.getTime() <= now
            ? t("savedDeposit.expired", { amount: money(s.amountCents), date: day(s.expiresAt) })
            : s.origin === "paid_in_full"
              ? t("savedDeposit.keptAtTill", { amount: money(s.amountCents), date: day(s.expiresAt) })
              : t("savedDeposit.kept", { amount: money(s.amountCents), date: day(s.expiresAt) })}
      </p>,
    );
  }
  if (data.depositTermsAcceptedAt) {
    lines.push(<p key="terms">{t("depositTermsAccepted", { date: fmt(data.depositTermsAcceptedAt) })}</p>);
  }
  if (data.validatedByName) lines.push(<p key="validated">{t("validatedBy", { name: data.validatedByName })}</p>);
  if (data.rescheduledAt) {
    // El último cambio de hora se hizo en Koibox (lo dice la marca, que se pone a la vez)
    const inKoibox = data.movedInKoiboxAt && data.movedInKoiboxAt.getTime() === data.rescheduledAt.getTime();
    lines.push(
      <p key="moved">
        {inKoibox
          ? t(
              data.movedInKoiboxChange === "staff"
                ? "movedInKoiboxStaff"
                : data.movedInKoiboxChange === "both"
                  ? "movedInKoiboxBoth"
                  : "movedInKoibox",
              { date: fmt(data.rescheduledAt) },
            )
          : t("rescheduledAt", { date: fmt(data.rescheduledAt) })}
      </p>,
    );
  }
  if (data.statusFromKoiboxAt && (data.status === "completed" || data.status === "no_show")) {
    lines.push(
      <p key="finished">
        {data.status === "no_show"
          ? t("noShowInKoibox", { date: fmt(data.statusFromKoiboxAt) })
          : t("completedInKoibox", { date: fmt(data.statusFromKoiboxAt) })}
      </p>,
    );
  }
  if (data.status === "cancelled" && data.cancelledAt) {
    lines.push(
      <p key="cancelled">
        {cancelledInKoibox && data.cancelledInKoiboxAt
          ? t("cancelledInKoibox", { date: fmt(data.cancelledInKoiboxAt) })
          : data.cancelledByName
            ? t("cancelledBy", { name: data.cancelledByName, date: fmt(data.cancelledAt) })
            : t("cancelledNoAuthor", { date: fmt(data.cancelledAt) })}
      </p>,
    );
  }
  // Anulada en Koibox: el motivo ya lo dice la línea de arriba
  if (data.cancelReason && !cancelledInKoibox) lines.push(<p key="reason">{t("reason", { reason: data.cancelReason })}</p>);
  // El dinero no se tocó al leer la anulación: que se vea que falta decidirlo
  if (cancelledInKoibox && depositUndecided) {
    lines.push(
      <p key="decide" className="font-medium text-danger">
        {t("koiboxDecideDeposit")}
      </p>,
    );
  }
  if (data.email) {
    const kind = t(`email.kinds.${data.email.kind}`);
    lines.push(
      <p key="email" className={data.email.status === "failed" ? "text-danger" : undefined}>
        {data.email.status === "sent" && t("email.sent", { kind, date: fmt(data.email.at) })}
        {data.email.status === "pending" && t("email.pending", { kind })}
        {data.email.status === "failed" && t("email.failed", { kind, error: data.email.error ?? "—" })}
      </p>,
    );
  }
  if (showNoEmail) lines.push(<p key="noEmail">{t("email.none")}</p>);

  const k = data.koibox ?? null;
  const koiboxStrip = k && (
    <div className={cn("flex flex-wrap items-center justify-between gap-3 rounded-lg px-3 py-2.5 text-sm", KOIBOX_TONE[k.kind].box)}>
      <div className="flex min-w-0 flex-[1_1_14rem] flex-col gap-0.5">
        <p className="inline-flex items-center gap-2 font-medium">
          <span aria-hidden className={cn("size-2.5 shrink-0 rounded-full", KOIBOX_TONE[k.kind].dot)} />
          {k.kind === "synced" && (k.cancelled ? tK("syncedCancelled") : tK("synced"))}
          {k.kind === "pending" && tK("pending")}
          {k.kind === "missing" && tK("missing")}
        </p>
        {k.kind === "synced" && (
          <p className="text-muted-foreground">
            {data.koiboxAccountLabel ?? k.account}
            {k.syncedAt ? ` · ${tK("syncedAt", { date: fmt(k.syncedAt) })}` : ""}
          </p>
        )}
        {k.kind === "pending" && <p className="text-muted-foreground">{tK(`work.${koiboxWorkKey(k.work)}`)}</p>}
        {k.kind === "pending" && k.lastError && <p className="text-danger">{tK("lastError", { error: k.lastError })}</p>}
        {k.kind === "missing" && <p className="text-muted-foreground">{tK("missingText")}</p>}
      </div>
      {canRetryKoibox && k.kind !== "synced" && <RetryKoiboxButton appointmentId={data.id} />}
      {/* ¿La anuló, la cambió o la marcó como «no vino» recepción en Koibox? Sin esperar al cron
          (cada 15 minutos). También en las de los últimos 2 días, que es cuando se marca si vino */}
      {canRetryKoibox &&
        k.kind === "synced" &&
        !k.cancelled &&
        (data.status === "booked" || data.status === "pending_deposit") &&
        data.startsAt.getTime() > now - CHECK_PAST_MS && <CheckKoiboxButton appointmentId={data.id} />}
    </div>
  );

  const actions = (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
      {showValidate && <ValidateButton appointmentId={data.id} />}
      <a href={whatsappHref} target="_blank" rel="noopener noreferrer" className={textAction()}>
        {payLink ? t("sendPayLink") : t("whatsapp")}
      </a>
      {payLink && <CopyLinkButton url={payLink} label={t("copyPayLink")} copiedLabel={t("payLinkCopied")} />}
      {showResend && <ResendEmailButton appointmentId={data.id} />}
      {/* Con el depósito guardado para otra cita, el pago ya no se devuelve */}
      {canRefund &&
        saved.length === 0 &&
        paidNow.map((p) => <RefundButton key={p.id} paymentId={p.id} amount={money(p.amountCents)} />)}
      {showKeepAtTill && savedConfig && data.depositCents !== null && (
        <KeepDepositButton
          appointmentId={data.id}
          variant={cancelledInKoibox ? "cancelled" : "till"}
          amount={money(data.depositCents)}
          until={day(savedDepositExpiry(new Date(now), savedConfig.months, zone))}
        />
      )}
      {showCancel && (
        <CancelButton
          appointmentId={data.id}
          keepDeposit={
            config.booking.deposit.saved && data.status === "booked" && paidAt && data.depositCents !== null
              ? {
                  amount: money(data.depositCents),
                  // Marcada si se anula con la misma antelación que se le pide a la clienta
                  defaultChecked:
                    data.startsAt.getTime() - now >= config.booking.cancellationNoticeHours * 3_600_000,
                }
              : null
          }
        />
      )}
    </div>
  );

  if (layout === "columns") {
    return (
      <div className="flex flex-col gap-4">
        <div className={cn("grid gap-4", k ? "md:grid-cols-3" : "md:grid-cols-2")}>
          <section className="space-y-1 text-sm">
            <h3 className={sectionLabel}>{t("client")}</h3>
            <p className="font-medium">{data.clientName}</p>
            {data.clientId !== undefined && (
              <Link href={`/admin/appointments/list?client=${data.clientId}`} className={cn(textAction(), "min-h-9")}>
                {t("allClientAppointments")}
              </Link>
            )}
            <p className="text-muted-foreground">
              {data.clientPhone}
              {data.clientEmail ? ` · ${data.clientEmail}` : ""}
            </p>
          </section>
          <section className="space-y-1 text-sm">
            <h3 className={sectionLabel}>{t("depositAndEmail")}</h3>
            <div className="space-y-0.5 text-muted-foreground">
              {lines.length > 0 ? lines : <p>{t("nothingMore")}</p>}
            </div>
          </section>
          {koiboxStrip}
        </div>
        <div className="border-t pt-2">{actions}</div>
      </div>
    );
  }

  return (
    <>
      {lines.length > 0 && <div className="space-y-0.5 text-sm text-muted-foreground">{lines}</div>}
      {koiboxStrip}
      <div className="pt-1">{actions}</div>
    </>
  );
}