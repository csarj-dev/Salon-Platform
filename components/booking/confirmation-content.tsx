import { notFound } from "next/navigation";
import { io } from "next/cache";
import { hasLocale } from "next-intl";
import { getTranslations } from "next-intl/server";
import { routing } from "@/i18n/routing";
import { Link } from "@/i18n/navigation";
import { buttonVariants } from "@/components/ui/button";
import { WhatsAppButton } from "@/components/whatsapp-button";
import { getConfirmation } from "@/lib/appointment-view";
import { collectorForAppointment } from "@/lib/collectors-db";
import { formatDateLong, formatDateTime, formatPrice } from "@/lib/format";
import { loadSalonConfig } from "@/lib/salon-config";
import { buildWhatsAppLink } from "@/lib/whatsapp-link";
import { cn } from "@/lib/utils";
import { AutoRefresh } from "@/components/auto-refresh";
import { OpenWhatsAppOnce } from "@/components/booking/open-whatsapp-once";
import { ClientCancel } from "@/components/booking/client-cancel";
import { RetryPayment } from "@/components/booking/pay-redirect";
import { clientChangeState } from "@/lib/client-changes";
import { depositTermsParts } from "@/lib/deposit-terms";
import { depositsSavedFrom } from "@/lib/deposit-credits";

type Props = {
  params: Promise<{ locale: string; token: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex justify-between gap-4 py-2">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="text-right font-medium">{children}</dd>
    </div>
  );
}

// Paso 6: la cita ya está creada. Se llega con el enlace secreto de la cita.
export async function ConfirmationContent({ params, searchParams }: Props) {
  const [{ locale, token }, query] = await Promise.all([params, searchParams]);
  if (!hasLocale(routing.locales, locale)) notFound();

  const [config, t] = await Promise.all([
    loadSalonConfig(),
    getTranslations({ locale, namespace: "Confirmation" }),
  ]);
  if (!config.booking.channels.includes("online")) notFound();

  // La hora actual cambia en cada visita: se excluye del prerenderizado con io() antes de leerla
  await io();
  const now = new Date();
  const view = await getConfirmation(token, locale, config.defaultLocale, now);
  if (!view) notFound();
  // Qué puede hacer la clienta desde aquí (de momento, cancelar; cambiar de hora llega después)
  const changes = clientChangeState(view, config, now);

  const zone = config.timezone;
  const when = formatDateTime(view.startsAt, locale, zone);
  const salonPhone = config.contact.whatsapp;
  const whatsapp = (message: string) => (salonPhone ? buildWhatsAppLink(salonPhone, message) : null);
  // El depósito se paga a quien cobra las citas de esa profesional (docs/collectors.md):
  // su forma de pago, sus instrucciones y su WhatsApp para pedir el enlace o mandar el comprobante
  const collector = await collectorForAppointment(view.id, config);
  const payPhone = collector.deposit.whatsapp;
  const payWhatsapp = (message: string) => (payPhone ? buildWhatsAppLink(payPhone, message) : null);

  const title = {
    booked: t("titleBooked"),
    pending_deposit: t("titlePending"),
    expired: t("titleExpired"),
    cancelled: t("titleCancelled"),
    completed: t("titleOther"),
    no_show: t("titleOther"),
  }[view.status];

  const deposit = view.depositCents !== null ? formatPrice(view.depositCents, locale, config.currency) : null;
  const instructions = collector.deposit.instructions;
  const policy = config.booking.deposit.policy;
  const proofHref = payWhatsapp(t("proofMessage", { id: view.id, service: view.serviceName, when }));
  const contactHref = whatsapp(t("contactMessage", { id: view.id, service: view.serviceName, when }));
  // Con depósito por WhatsApp, se pide el enlace de cobro por chat en vez de seguir instrucciones
  const viaWhatsApp = collector.deposit.mode === "whatsapp";
  const payLinkHref = payWhatsapp(
    t("payLinkMessage", { id: view.id, service: view.serviceName, when, amount: deposit ?? "" }),
  );

  const steps = viaWhatsApp
    ? [t("stepAskLink"), t("stepPay"), t("stepConfirmed")]
    : [t("stepPayInstructions"), t("stepSendProof"), t("stepConfirmed")];

  // Depósito con tarjeta (docs/collectors.md): la clienta paga en la página de Redsys y vuelve aquí
  // con ?pay=ok (dice que pagó: se espera a que Redsys lo confirme) o ?pay=ko (no se completó)
  const byCard = collector.deposit.mode === "card";
  const cardPending = view.status === "pending_deposit" && byCard;
  // Si la cita la creó recepción, aún no aceptó las condiciones del depósito: casilla antes de pagar
  const [tb, tLegal] = await Promise.all([
    getTranslations({ locale, namespace: "Booking" }),
    getTranslations({ locale, namespace: "Legal" }),
  ]);
  const terms =
    cardPending && view.depositTermsAcceptedAt === null && view.depositCents !== null
      ? {
          ...depositTermsParts(tb, view.depositCents, locale, config),
          linkLabel: tLegal("nav.bookingTerms"),
          errorLabel: tb("errorDepositTerms"),
        }
      : null;
  const payParam = query.pay;
  const checking = cardPending && payParam === "ok";
  const failed = cardPending && payParam === "ko";
  const minutesLeft = view.depositDueAt
    ? Math.max(1, Math.ceil((view.depositDueAt.getTime() - now.getTime()) / 60_000))
    : 0;
  const pendingTitle = !byCard
    ? title
    : checking
      ? t("cardCheckingTitle")
      : failed
        ? t("cardFailedTitle")
        : t("cardPendingTitle");
  // Depósito guardado (booking.deposit.saved): al anular a tiempo con el depósito pagado se le guarda.
  // Antes de anular se le avisa; una vez anulada, se le dice cuánto y hasta cuándo.
  const keepsDeposit =
    config.booking.deposit.saved !== undefined && view.depositPaidAt !== null && deposit !== null;
  const keepNote = keepsDeposit ? t("keepDepositNote", { amount: deposit }) : null;
  const savedDeposits = view.status === "cancelled" && keepsDeposit ? await depositsSavedFrom(view.id) : [];
  // Lo que queda por pagar en el salón, una vez pagado el depósito
  const inSalon =
    view.depositPaidAt && view.depositCents !== null && view.priceCents > view.depositCents
      ? formatPrice(view.priceCents - view.depositCents, locale, config.currency)
      : null;

  return (
    <div className="mx-auto max-w-xl px-6 py-8">
      {/* Mientras espera el depósito, la página se actualiza sola para mostrar la confirmación.
          Con tarjeta, solo al volver de pagar, y a menudo: el aviso de Redsys llega en segundos */}
      {view.status === "pending_deposit" && !byCard && <AutoRefresh />}
      {checking && <AutoRefresh everyMs={3_000} stopAfterMs={2 * 60_000} />}
      {view.status === "pending_deposit" && viaWhatsApp && payLinkHref && (
        <OpenWhatsAppOnce href={payLinkHref} />
      )}
      {(view.status === "booked" || (view.status === "pending_deposit" && !byCard)) && (
        <span
          aria-hidden="true"
          className="mb-3 flex size-12 items-center justify-center rounded-full bg-primary text-xl text-primary-foreground"
        >
          ✓
        </span>
      )}
      <h1 className="font-display text-3xl font-semibold tracking-tight">
        {view.status === "pending_deposit" ? pendingTitle : title}
      </h1>
      <p className="mt-1 text-sm text-muted-foreground">{t("reference", { id: view.id })}</p>
      {view.status === "booked" && view.rescheduledAt && (
        <p className="mt-1 text-sm text-muted-foreground">
          {t("rescheduledOn", { date: formatDateTime(view.rescheduledAt, locale, zone) })}
        </p>
      )}

      {cardPending && deposit && (
        <section className="mt-6 space-y-3">
          {checking ? (
            <p className="rounded-lg bg-muted p-3 text-sm leading-relaxed">{t("cardCheckingText")}</p>
          ) : (
            <>
              {failed && (
                <div role="alert" className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm">
                  {t("cardFailedAlert")}
                </div>
              )}
              <p className="rounded-lg bg-muted p-3 text-sm leading-relaxed">
                {/* Las que crea recepción tienen horas de plazo: se dice hasta cuándo, no los minutos */}
                {minutesLeft > 120 && view.depositDueAt
                  ? t.rich("cardHoldUntil", {
                      date: formatDateTime(view.depositDueAt, locale, zone),
                      b: (chunks) => <strong className="font-semibold">{chunks}</strong>,
                    })
                  : t.rich("cardHold", {
                      minutes: minutesLeft,
                      b: (chunks) => <strong className="font-semibold">{chunks}</strong>,
                    })}
              </p>
              <RetryPayment
                token={token}
                locale={locale}
                label={failed ? t("cardRetry", { amount: deposit }) : t("cardPay", { amount: deposit })}
                pendingLabel={t("cardRetrying")}
                errorLabel={t("cardRetryError")}
                terms={terms}
              />
              <Link
                href="/booking"
                className={cn(buttonVariants({ variant: "outline", size: "lg" }), "h-12 w-full px-5")}
              >
                {t("cardOtherTime")}
              </Link>
            </>
          )}
        </section>
      )}

      <dl className="mt-6 divide-y rounded-lg border px-4">
        <Row label={t("service")}>{view.serviceName}</Row>
        <Row label={t("when")}>{when}</Row>
        <Row label={t("where")}>
          {view.locationName}
          {view.locationAddress && (
            <span className="block text-sm font-normal text-muted-foreground">
              {view.locationAddress}
            </span>
          )}
        </Row>
        <Row label={t("with")}>{view.staffName}</Row>
        <Row label={t("price")}>{formatPrice(view.priceCents, locale, config.currency)}</Row>
        {deposit && <Row label={view.depositPaidAt ? t("depositPaidRow") : t("depositRow")}>{deposit}</Row>}
        {inSalon && <Row label={t("inSalonRow")}>{inSalon}</Row>}
      </dl>

      {view.depositTermsAcceptedAt && (
        <p className="mt-4 rounded-lg bg-muted/50 p-3 text-sm">
          {t("depositTermsAccepted", { date: formatDateTime(view.depositTermsAcceptedAt, locale, zone) })}
        </p>
      )}

      {view.status === "pending_deposit" && !byCard && deposit && view.depositDueAt && (
        <section className="mt-6 space-y-3 rounded-lg border bg-muted/50 p-4">
          <h2 className="font-medium">{t("depositTitle", { amount: deposit })}</h2>
          <p className="text-sm">
            {t("depositDue", { date: formatDateTime(view.depositDueAt, locale, zone) })}
          </p>
          {!viaWhatsApp && (
            <div>
              <h3 className="text-sm font-medium">{t("howToPay")}</h3>
              <p className="mt-1 whitespace-pre-line text-sm">
                {instructions?.[locale] ?? instructions?.[config.defaultLocale] ?? t("payNoInstructions")}
              </p>
            </div>
          )}
          {policy && (
            <div>
              <h3 className="text-sm font-medium">{t("policy")}</h3>
              <p className="mt-1 whitespace-pre-line text-sm text-muted-foreground">
                {policy[locale] ?? policy[config.defaultLocale]}
              </p>
            </div>
          )}
          <div>
            <h3 className="text-sm font-medium">{t("stepsTitle")}</h3>
            <ol className="mt-1 list-decimal space-y-1 pl-5 text-sm">
              {steps.map((step) => (
                <li key={step}>{step}</li>
              ))}
            </ol>
            <p className="mt-2 text-sm text-muted-foreground">{t("stepsKeepPage")}</p>
          </div>
          {/* Botón del paso 1/2: abre WhatsApp en pestaña nueva (también sirve si al reservar no se abrió) */}
          {viaWhatsApp
            ? payLinkHref && <WhatsAppButton href={payLinkHref}>{t("payLinkButton")}</WhatsAppButton>
            : proofHref && <WhatsAppButton href={proofHref}>{t("sendProof")}</WhatsAppButton>}
        </section>
      )}

      {view.status === "booked" && (
        <p className="mt-6 text-sm text-muted-foreground">
          {changes.cancel === "allowed" && changes.reschedule === "allowed"
            ? t("selfHelpBoth", { date: formatDateTime(changes.deadline, locale, zone) })
            : changes.cancel === "allowed"
              ? t("selfHelp", { date: formatDateTime(changes.deadline, locale, zone) })
              : changes.cancel === "too_late"
                ? t("tooLateHelp", { hours: config.booking.cancellationNoticeHours })
                : t("bookedHelp", { hours: config.booking.cancellationNoticeHours })}
        </p>
      )}
      {view.status === "expired" && (
        <p className="mt-6 text-sm text-muted-foreground">{t("expiredHelp")}</p>
      )}
      {view.status === "cancelled" && (
        <p className="mt-6 text-sm text-muted-foreground">{t("cancelledHelp")}</p>
      )}
      {savedDeposits.map((s) => (
        <p key={s.id} className="mt-3 rounded-lg bg-success/10 p-3 text-sm leading-relaxed">
          {t("depositSaved", {
            amount: formatPrice(s.amountCents, locale, config.currency),
            date: formatDateLong(s.expiresAt, locale, zone),
          })}
        </p>
      ))}

      <div className="mt-6 flex flex-wrap items-center gap-2">
        {view.status === "booked" && changes.reschedule === "allowed" && (
          <Link href={`/booking/confirmed/${token}/change`} className={cn(buttonVariants({ size: "lg" }), "h-11 px-5")}>
            {t("change")}
          </Link>
        )}
        {view.status === "booked" && changes.cancel === "allowed" && (
          <ClientCancel token={token} kind="booked" keepNote={keepNote} />
        )}
        {view.status === "pending_deposit" && changes.cancel === "allowed" && (
          <ClientCancel token={token} kind="pending" />
        )}
        {(view.status === "expired" || view.status === "cancelled") && (
          <Link href="/booking" className={cn(buttonVariants({ size: "lg" }), "h-11 px-5")}>
            {t("bookAgain")}
          </Link>
        )}
        {view.status === "booked" && contactHref && (
          <WhatsAppButton href={contactHref} variant="outline">
            {t("contact")}
          </WhatsAppButton>
        )}
        {(view.status === "booked" || (view.status === "pending_deposit" && !byCard)) && (
          <a
            href={`/api/appointments/${token}/calendar?lang=${locale}`}
            download
            className={cn(buttonVariants({ variant: "outline", size: "lg" }), "h-11 px-5")}
          >
            {t("addToCalendar")}
          </a>
        )}
        <Link href="/" className={cn(buttonVariants({ variant: "ghost", size: "lg" }), "h-11 px-5")}>
          {t("home")}
        </Link>
      </div>
    </div>
  );
}
