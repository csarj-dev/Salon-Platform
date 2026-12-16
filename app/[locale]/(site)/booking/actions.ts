"use server";

import { after } from "next/server";
import { hasLocale } from "next-intl";
import { getTranslations } from "next-intl/server";
import { redirect } from "@/i18n/navigation";
import { routing } from "@/i18n/routing";
import { getConfirmation } from "@/lib/appointment-view";
import { KoiboxUnavailableError, confirmBookingSlot } from "@/lib/availability-source";
import { parseFlowParams } from "@/lib/booking-flow";
import { clientFormSchema, phoneSchema } from "@/lib/booking-schema";
import { createAppointment, toBookingOptions } from "@/lib/booking";
import { pushNewWebBooking, writesToKoibox } from "@/lib/koibox-sync";
import { startCardPayment } from "@/lib/card-payment";
import { collectorForAppointment, collectorForStaff } from "@/lib/collectors-db";
import { depositHoldHours, paysThroughWhatsApp } from "@/lib/deposit";
import {
  checkDepositProof, requestDepositCode, verifyDepositCode, type SavedDepositUse,
} from "@/lib/deposit-codes";
import { depositPartsFor, matchSavedDeposits } from "@/lib/deposit-credits";
import { sendDepositCodeEmail } from "@/lib/email/deposit-code-email";
import type { PaymentForm } from "@/lib/redsys/gateway";
import { formatDateTime, formatPrice } from "@/lib/format";
import { loadSalonConfig } from "@/lib/salon-config";
import { buildWhatsAppLink } from "@/lib/whatsapp-link";
import { sendAppointmentEmail } from "@/lib/email/appointment-email";

export type BookingFormState = {
  // saved_deposit: el depósito guardado ya no vale para esta reserva (se usó, caducó o cambió la profesional)
  error?: "invalid" | "slot_taken" | "slot_unavailable" | "saved_deposit" | "server";
  // Campos con error, para marcarlos
  fields?: Partial<Record<"name" | "phone" | "email" | "depositTerms" | "consent", true>>;
  // Lo que escribió la clienta, para no obligarla a repetirlo
  values?: { name: string; phone: string; email: string };
  // Reserva hecha con la pestaña de WhatsApp ya abierta (ordenador): el formulario
  // carga el chat en esa pestaña y lleva esta a la confirmación
  done?: { publicToken: string; whatsappHref: string | null };
  // Depósito con tarjeta: la cita ya está guardada y el formulario lleva a la página de pago
  pay?: PaymentForm;
};

const text = (data: FormData, key: string) => {
  const v = data.get(key);
  return typeof v === "string" ? v : "";
};

// Recibe el formulario del paso 5. Nada de lo que llega se da por bueno:
// la hora se vuelve a comprobar contra la disponibilidad real en createAppointment.
export async function submitBooking(
  _previous: BookingFormState,
  formData: FormData,
): Promise<BookingFormState> {
  const locale = text(formData, "locale");
  if (!hasLocale(routing.locales, locale)) return { error: "server" };

  const values = {
    name: text(formData, "name"),
    phone: text(formData, "phone"),
    email: text(formData, "email"),
  };

  // 1. Qué se reserva (mismo formato que la URL, así se valida con las mismas reglas)
  const flow = parseFlowParams({
    location: text(formData, "location"),
    service: text(formData, "service"),
    staff: text(formData, "staff"),
    at: text(formData, "at"),
  });
  if (!flow.location || !flow.services || !flow.staff || !flow.at) {
    return { error: "slot_unavailable", values };
  }

  // 2. Datos de la clienta
  const consent = formData.get("consent") === "on";
  // La casilla del depósito solo sale si el servicio lo pide (el formulario lo indica).
  // Aunque el navegador mintiera, createAppointment la vuelve a exigir con el depósito real.
  const depositTermsShown = formData.get("depositTermsShown") === "1";
  const depositTerms = formData.get("depositTerms") === "on";
  const client = clientFormSchema.safeParse(values);
  if (!client.success || !consent || (depositTermsShown && !depositTerms)) {
    const fields: NonNullable<BookingFormState["fields"]> = {};
    if (!client.success) {
      for (const issue of client.error.issues) {
        const key = issue.path[0];
        if (key === "name" || key === "phone" || key === "email") fields[key] = true;
      }
    }
    if (depositTermsShown && !depositTerms) fields.depositTerms = true;
    if (!consent) fields.consent = true;
    return { error: "invalid", fields, values };
  }

  let publicToken: string;
  // Si el salón cobra el depósito con enlace por WhatsApp: el chat al que mandar a la clienta
  let whatsappHref: string | null = null;
  try {
    const config = await loadSalonConfig();
    const tb = await getTranslations({ locale, namespace: "Booking" });
    const now = new Date();
    const startsAt = new Date(flow.at);

    // 3. ¿Sigue libre? Con "cualquiera" se asigna la primera profesional libre a esa hora.
    //    En modo Koibox se pregunta a Koibox sin caché; si no responde, no se reserva.
    let staffId: number | null;
    try {
      staffId = await confirmBookingSlot(config, flow.location, flow.services, flow.staff, startsAt, now);
    } catch (error) {
      if (!(error instanceof KoiboxUnavailableError)) throw error;
      console.error(error);
      return { error: "server", values };
    }
    if (staffId === null) return { error: "slot_unavailable", values };

    // Quién cobra a esa profesional decide cómo se paga el depósito y cuánto se guarda el hueco:
    // con tarjeta se paga ahora mismo, así que se guarda solo unos minutos
    const collector = await collectorForStaff(staffId, config);
    const byCard = collector.deposit.mode === "card";

    // Con «Tengo un depósito guardado»: la prueba del código comprobado y los depósitos que pagan
    // esta reserva con la profesional que al final la hace (de ella depende quién cobra)
    let savedDeposit: SavedDepositUse | undefined;
    const proof = text(formData, "savedDepositProof");
    if (proof) {
      const check = await checkDepositProof(proof, client.data.phone, now, config.phoneCountryCode);
      const match = check.ok
        ? await matchSavedDeposits(check.clientId, await depositPartsFor(flow.services), collector.id, check.email, now)
        : null;
      if (!check.ok || !match) return { error: "saved_deposit", values };
      savedDeposit = { creditIds: match.creditIds, codeId: check.codeId };
    }

    const bookingOptions = {
      ...toBookingOptions(config),
      depositHoldHours: depositHoldHours(collector.deposit.mode, config.booking.deposit),
      // El mismo texto que ve en la casilla, con el importe real: es el que se guarda con la cita
      depositTermsText: (cents: number) =>
        `${tb("depositTermsStrong", { amount: formatPrice(cents, locale, config.currency) })} ${
          config.booking.deposit.saved
            ? tb("depositTermsRestSaved", { hours: config.booking.cancellationNoticeHours })
            : tb("depositTermsRest")
        }`,
      savedDeposit,
    };

    // 4. Crear la cita (comprueba otra vez el hueco, y la base de datos impide solapes)
    const result = await createAppointment(
      {
        locationId: flow.location,
        serviceIds: flow.services,
        staffId,
        startsAt,
        source: "web",
        client: client.data,
        locale,
        consent,
        depositTermsAccepted: depositTerms,
      },
      bookingOptions,
      now,
    );

    if (!result.ok) {
      if (result.reason === "deposit_terms") return { error: "invalid", fields: { depositTerms: true }, values };
      if (result.reason === "slot_taken") return { error: "slot_taken", values };
      if (result.reason === "saved_deposit_gone") return { error: "saved_deposit", values };
      if (result.reason === "invalid_input") return { error: "invalid", values };
      return { error: "slot_unavailable", values };
    }

    // 5. Con Koibox: apuntarla allí. Si Koibox no la acepta, nuestra cita queda anulada
    //    y la clienta elige otra hora. Va antes del correo, para no confirmar algo que no vale.
    if (writesToKoibox(config)) {
      const pushed = await pushNewWebBooking(result.appointmentId, config, { now });
      if (!pushed.ok) return { error: pushed.reason, values };
    }

    publicToken = result.publicToken;

    // Depósito con tarjeta: el formulario lleva a la clienta a la página de pago. La cita queda
    // pendiente hasta que Redsys confirme el pago (aviso o vuelta: /api/payments/redsys/*).
    // Si no se puede abrir el pago, sigue como siempre hasta la página de su cita (abajo), que deja
    // volver a intentarlo.
    if (result.deposit && byCard) {
      try {
        const pay = await startCardPayment(result.appointmentId, publicToken, locale, config, tb("payDescription"));
        if (pay.ok) return { pay: pay.form };
        console.error(`[booking] no se pudo empezar el pago de la cita ${result.appointmentId}: ${pay.reason}`);
      } catch (error) {
        console.error(`[booking] no se pudo empezar el pago de la cita ${result.appointmentId}`, error);
      }
    }
    // Sin depósito, la cita ya está confirmada: se avisa por correo después de responder.
    // Con depósito, el correo sale cuando recepción valida el pago.
    if (result.status === "booked") {
      const appointmentId = result.appointmentId;
      after(() => sendAppointmentEmail(appointmentId, "confirmation"));
    }
    // La cita ya existe. Preparar el WhatsApp no puede hacer que la clienta vea un error:
    // si algo falla aquí, simplemente va a la página de confirmación, que tiene el mismo botón.
    try {
      // El enlace se pide a quien cobra las citas de esa profesional (docs/collectors.md)
      const collector = result.deposit ? await collectorForAppointment(result.appointmentId, config) : null;
      const phone = collector?.deposit.whatsapp;
      if (collector && phone && result.deposit && paysThroughWhatsApp(collector.deposit.mode, result.status)) {
        const view = await getConfirmation(publicToken, locale, config.defaultLocale, now);
        if (view) {
          const t = await getTranslations({ locale, namespace: "Confirmation" });
          whatsappHref = buildWhatsAppLink(
            phone,
            t("payLinkMessage", {
              id: view.id,
              service: view.serviceName,
              when: formatDateTime(view.startsAt, locale, config.timezone),
              amount: formatPrice(result.deposit.cents, locale, config.currency),
            }),
          );
        }
      }
    } catch (error) {
      console.error("No se pudo preparar el enlace de WhatsApp del depósito", error);
    }
  } catch (error) {
    console.error("No se pudo crear la reserva", error);
    return { error: "server", values };
  }

  // En ordenador el formulario ya abrió una pestaña vacía para WhatsApp: no se redirige,
  // se le devuelve el enlace para que lo cargue ahí y esta pestaña pase a la confirmación
  if (formData.get("whatsappTab") === "1") return { done: { publicToken, whatsappHref } };
  // En móvil (o si el navegador bloqueó la pestaña): primero a la confirmación, que abre WhatsApp.
  // Así, al volver del chat, la clienta está en una página que se actualiza sola.
  if (whatsappHref) {
    redirect({ href: { pathname: `/booking/confirmed/${publicToken}`, query: { whatsapp: "1" } }, locale });
  }
  // redirect lanza una excepción propia de Next: tiene que ir fuera del try/catch
  redirect({ href: `/booking/confirmed/${publicToken}`, locale });

  // Nunca se llega aquí (redirect no devuelve), pero TypeScript no lo sabe
  // porque `redirect` sale de createNavigation y no está declarada como `never` de forma explícita
  return {};
}


// ---- «Tengo un depósito guardado»: pedir y comprobar el código (lib/deposit-codes.ts) ----

export type DepositCodeRequestResult =
  | { ok: true; requestId: string; maskedEmail: string; amount: string; expiresAt: string }
  | { ok: false; reason: "invalid" | "none" | "server" }
  | { ok: false; reason: "locked"; until: string };

// Manda el código si hay depósitos guardados que pagan esta reserva. A quien no los tiene se le
// contesta lo mismo con cualquier teléfono o correo («none»).
export async function requestDepositCodeAction(input: {
  locale: string;
  phone: string;
  email: string;
  serviceIds: number[];
  staffId: number; // la profesional que se espera que haga la cita
}): Promise<DepositCodeRequestResult> {
  if (!hasLocale(routing.locales, input.locale)) return { ok: false, reason: "invalid" };
  const phone = phoneSchema.safeParse(input.phone);
  const email = clientFormSchema.shape.email.safeParse(input.email);
  const ids = Array.isArray(input.serviceIds) ? input.serviceIds.filter((n) => Number.isInteger(n) && n > 0) : [];
  if (!phone.success || !email.success || ids.length === 0 || !Number.isInteger(input.staffId)) {
    return { ok: false, reason: "invalid" };
  }

  try {
    const config = await loadSalonConfig();
    if (!config.booking.deposit.saved) return { ok: false, reason: "none" };
    const now = new Date();
    const result = await requestDepositCode(
      { phone: phone.data, email: email.data, serviceIds: ids, staffId: input.staffId },
      config,
      now,
    );
    if (!result.ok) {
      return result.reason === "locked"
        ? { ok: false, reason: "locked", until: result.until.toISOString() }
        : { ok: false, reason: "none" };
    }
    const sent = await sendDepositCodeEmail(
      { to: email.data, code: result.code, cents: result.cents, locale: input.locale },
      config,
    );
    if (!sent) return { ok: false, reason: "server" };
    return {
      ok: true,
      requestId: result.requestId,
      maskedEmail: result.maskedEmail,
      amount: formatPrice(result.cents, input.locale, config.currency),
      expiresAt: result.expiresAt.toISOString(),
    };
  } catch (error) {
    console.error("[booking] pedir código del depósito guardado", error);
    return { ok: false, reason: "server" };
  }
}

export type DepositCodeVerifyResult =
  | { ok: true; proof: string }
  | { ok: false; reason: "wrong"; attemptsLeft: number }
  | { ok: false; reason: "locked"; until: string }
  // invalid: lo escrito no es un código de 6 cifras (no gasta intento)
  | { ok: false; reason: "invalid" | "expired" | "server" };

export async function verifyDepositCodeAction(requestId: string, code: string): Promise<DepositCodeVerifyResult> {
  if (typeof requestId !== "string" || typeof code !== "string" || !/^\s*\d[\d\s]{4,10}\d\s*$/.test(code)) {
    return { ok: false, reason: "invalid" };
  }
  try {
    const result = await verifyDepositCode(requestId, code);
    if (result.ok) return result;
    if (result.reason === "locked") return { ok: false, reason: "locked", until: result.until.toISOString() };
    if (result.reason === "wrong") return result;
    return { ok: false, reason: "expired" };
  } catch (error) {
    console.error("[booking] comprobar código del depósito guardado", error);
    return { ok: false, reason: "server" };
  }
}