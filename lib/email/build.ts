import { createTranslator } from "next-intl";
import { appointmentUrl as urlOfAppointment, appUrl, reviewUrl } from "../app-url";
import { formatDateLong, formatDateTime, formatDayLong, formatPrice } from "../format";
import { REVIEW_LINK_DAYS } from "../review-rules";
import type { SalonConfig } from "../salon-config";
import type { EmailMessage } from "./driver";
import { buildIcs } from "./ics";
import { renderEmail, type EmailRow } from "./render";

// Mensajes de la carpeta messages/ (se cargan por idioma, igual que hace la web)
export type Messages = Record<string, unknown>;

// deposit_saved: se le guardó el depósito al cobrarle el servicio entero en caja (o, si recepción
// anuló la cita en Koibox, al decidir el equipo guardárselo)
// deposit_pending: recepción creó la cita con enlace de pago; lleva el enlace y hasta cuándo
// review_request: al día siguiente de la cita, para que la valore
export type EmailKind =
  | "confirmation" | "cancellation" | "reminder" | "rescheduled" | "deposit_saved" | "deposit_pending"
  | "review_request";

export type EmailData = {
  appointmentId: number;
  publicToken: string;
  startsAt: Date;
  endsAt: Date;
  // Idioma ya resuelto (uno de los del salón)
  locale: string;
  clientName: string;
  clientEmail: string | null;
  serviceName: string;
  locationName: string;
  locationAddress: string | null;
  mapsUrl: string | null;
  staffName: string;
  priceCents: number;
  depositCents: number | null;
  depositDueAt?: Date | null; // hasta cuándo se puede pagar (solo lo usa deposit_pending)
  // Al anular: lo que se le guardó del depósito y hasta cuándo (null = nada).
  // origin: "cancelled" (al anular) o "paid_in_full" (al cobrarle en caja el servicio entero)
  savedDeposit?: { cents: number; expiresAt: Date; origin?: string } | null;
};

// El idioma guardado en la cita si el salón lo ofrece; si no, el del salón
export function pickEmailLocale(
  stored: string | null | undefined,
  config: Pick<SalonConfig, "locales" | "defaultLocale">,
): string {
  return stored && config.locales.includes(stored) ? stored : config.defaultLocale;
}

// ───────── Contenido (puro: no toca la base de datos ni la red) ─────────

export function buildAppointmentEmail(
  kind: EmailKind,
  data: EmailData,
  config: SalonConfig,
  messages: Messages,
  now: Date,
  env: Record<string, string | undefined> = process.env,
): Omit<EmailMessage, "to" | "idempotencyKey"> {
    const t = createTranslator({
        locale: data.locale,
        messages: messages as Parameters<typeof createTranslator>[0]["messages"],
        namespace: "Email",
        // Si falta un texto o está mal escrito, se corta: mejor un correo "fallido" en
        // email_log (con el motivo) que uno enviado con "Email.confirmation.subject" de asunto
        onError: (error) => {
        throw error;
        },
    });
  const base = appUrl(env);
  const when = formatDateTime(data.startsAt, data.locale, config.timezone);
  const salon = config.name;

  const rows: EmailRow[] = [
    { label: t("common.service"), value: data.serviceName },
    { label: t("common.when"), value: when },
    {
      label: t("common.where"),
      value: [data.locationName, data.locationAddress].filter(Boolean).join(", "),
      ...(data.mapsUrl ? { href: data.mapsUrl } : {}),
    },
    { label: t("common.with"), value: data.staffName },
    { label: t("common.price"), value: formatPrice(data.priceCents, data.locale, config.currency) },
  ];
  if (data.depositCents !== null && kind !== "cancellation") {
    rows.push({
      label: t("common.deposit"),
      value: formatPrice(data.depositCents, data.locale, config.currency),
    });
  }

  // Lo que la clienta puede hacer sola desde "Ver mi cita" (cambiar y cancelar, solo cancelar,
  // o nada: entonces que avise al salón)
  const { cancel, reschedule } = config.booking.clientChanges;
  const cancelNotice = t(
    cancel && reschedule ? "common.changeNoticeSelf" : cancel ? "common.cancelNoticeSelf" : "common.cancelNotice",
    { hours: config.booking.cancellationNoticeHours },
  );
  const appointmentUrl = urlOfAppointment(data.publicToken, data.locale, env);

  const contactLines: string[] = [salon];
  if (config.contact.email) contactLines.push(config.contact.email);
  if (config.contact.whatsapp) contactLines.push(`WhatsApp +${config.contact.whatsapp}`);

  const layoutBase = {
    lang: data.locale,
    salonName: salon,
    greeting: t("common.greeting", { name: data.clientName }),
    footer: contactLines,
    colors: { primary: config.theme.primary, primaryForeground: config.theme.primaryForeground },
  };

  if (kind === "cancellation") {
    const intro = [t("cancellation.intro", { when, service: data.serviceName })];
    if (data.savedDeposit) {
      intro.push(
        t("cancellation.depositSaved", {
          amount: formatPrice(data.savedDeposit.cents, data.locale, config.currency),
          date: formatDateLong(data.savedDeposit.expiresAt, data.locale, config.timezone),
        }),
      );
    } else if (data.depositCents !== null) {
      intro.push(t("cancellation.deposit"));
    }
    const { html, text } = renderEmail({
      ...layoutBase,
      preheader: t("cancellation.preheader", { when, service: data.serviceName }),
      intro,
      rows: [],
      outro: [t("cancellation.rebook")],
      button: { label: t("cancellation.rebookButton"), url: `${base}/${data.locale}/services` },
    });
    return { subject: t("cancellation.subject", { salon }), html, text };
  }

  if (kind === "deposit_saved") {
    // Sin depósito guardado no hay nada que contar: se corta y queda como fallido en email_log
    if (!data.savedDeposit) throw new Error("La cita no tiene depósito guardado");
    const amount = formatPrice(data.savedDeposit.cents, data.locale, config.currency);
    const date = formatDateLong(data.savedDeposit.expiresAt, data.locale, config.timezone);
    const { html, text } = renderEmail({
      ...layoutBase,
      preheader: t("depositSaved.preheader", { amount, date }),
      // Guardado al anular (la anuló recepción en Koibox) o al cobrarle en caja el servicio entero
      intro: [
        t(data.savedDeposit.origin === "cancelled" ? "depositSaved.introCancelled" : "depositSaved.intro", {
          when,
          service: data.serviceName,
          amount,
          date,
        }),
      ],
      rows: [],
      outro: [t("depositSaved.howTo")],
      button: { label: t("depositSaved.button"), url: `${base}/${data.locale}/services` },
    });
    return { subject: t("depositSaved.subject", { salon }), html, text };
  }

  if (kind === "deposit_pending") {
    // Sin importe o sin plazo no hay nada que pedir: se corta y queda como fallido en email_log
    if (data.depositCents === null || !data.depositDueAt) throw new Error("La cita no espera ningún depósito");
    const amount = formatPrice(data.depositCents, data.locale, config.currency);
    const due = formatDateTime(data.depositDueAt, data.locale, config.timezone);
    const { html, text } = renderEmail({
      ...layoutBase,
      preheader: t("depositPending.preheader", { amount, due }),
      intro: [t("depositPending.intro", { amount, due })],
      rows,
      outro: [t("depositPending.after")],
      button: { label: t("depositPending.button"), url: appointmentUrl },
    });
    return { subject: t("depositPending.subject", { salon }), html, text };
  }

  if (kind === "review_request") {
    const url = reviewUrl(data.publicToken, data.locale, env);
    const { html, text } = renderEmail({
      ...layoutBase,
      preheader: t("reviewRequest.preheader"),
      intro: [
        t("reviewRequest.intro", {
          service: data.serviceName,
          staff: data.staffName,
          day: formatDayLong(data.startsAt, data.locale, config.timezone),
        }),
      ],
      rows: [],
      stars: {
        title: t("reviewRequest.stars"),
        items: [1, 2, 3, 4, 5].map((n) => ({ label: t("reviewRequest.starLabel", { n }), url: `${url}?stars=${n}` })),
        low: t("reviewRequest.low"),
        high: t("reviewRequest.high"),
        color: config.theme.star,
        background: config.theme.muted,
      },
      outro: [t("reviewRequest.howTo"), t("reviewRequest.expires", { days: REVIEW_LINK_DAYS })],
      footerLink: { text: t("reviewRequest.stopText"), label: t("reviewRequest.stop"), url: `${url}/stop` },
    });
    return { subject: t("reviewRequest.subject", { salon }), html, text };
  }

  const intro = [t(`${kind}.intro`)];
  const outro = [cancelNotice];
  const attachments: EmailMessage["attachments"] = [];
  if (kind === "confirmation" || kind === "rescheduled") {
    outro.push(t(`${kind}.calendar`));
    const ics = buildIcs({
      // Al cambiar de hora, el mismo UID con una versión mayor: el calendario mueve el evento
      ...(kind === "rescheduled" ? { sequence: Math.floor(now.getTime() / 1000) } : {}),
      uid: `appointment-${data.appointmentId}@${new URL(base).hostname}`,
      startsAt: data.startsAt,
      endsAt: data.endsAt,
      summary: `${data.serviceName} · ${salon}`,
      description: `${t("common.with")}: ${data.staffName}\n${appointmentUrl}`,
      location: [data.locationName, data.locationAddress].filter(Boolean).join(", "),
      now,
    });
    attachments.push({ filename: "cita.ics", content: Buffer.from(ics, "utf8").toString("base64") });
  }

  const { html, text } = renderEmail({
    ...layoutBase,
    preheader: t(`${kind}.preheader`, { when }),
    intro,
    rows,
    outro,
    button: { label: t("common.viewAppointment"), url: appointmentUrl },
  });
  return {
    subject: t(`${kind}.subject`, { salon }),
    html,
    text,
    ...(attachments.length ? { attachments } : {}),
  };
}