"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { getLocale } from "next-intl/server";
import { z } from "zod";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { appointment } from "@/db/schema";
import { freeGapsFor } from "@/lib/agenda-gaps";
import { isDepositOverdue } from "@/lib/deposit";
import { hasAppointmentPage } from "@/lib/deposit-link";
import { resendKind } from "@/lib/email/resend-kind";
import { cancelAppointment, toChangeOptions } from "@/lib/appointment-changes";
import { keepDepositAtTill, toSavedDepositOptions } from "@/lib/deposit-credits";
import { checkKoiboxAppointment, type KoiboxCheckChange } from "@/lib/koibox-changes";
import { adoptKoiboxAppointment } from "@/lib/koibox-adopt";
import { KoiboxError } from "@/lib/koibox/limits";
import { markDepositPaid } from "@/lib/deposit-db";
import { refundPayment } from "@/lib/payments-db";
import {
  koiboxPanelApiFor, pushNewWebBooking, retryKoiboxSync, syncKoiboxChange, syncPendingKoibox, writesToKoibox,
} from "@/lib/koibox-sync";
import {
  createStaffAppointment, findClientByPhone, savedDepositFor, type ClientLookup, type StaffBookingResult,
} from "@/lib/staff-booking";
import { hasSeveralCollectors, salonCollectors } from "@/lib/collectors";
import { loadSalonConfig } from "@/lib/salon-config";
import { listSavedDeposits } from "@/lib/saved-deposits";
import { requireStaff } from "@/lib/session";
import { sendAppointmentEmail } from "@/lib/email/appointment-email";
import {
  moveStaffAppointment, previewStaffMove, type StaffMovePreview, type StaffMoveResult,
} from "@/lib/move-appointment";

export type StaffActionResult =
  | { ok: true }
  | { ok: false; error: "invalid" | "notFound" | "notPending" | "notChangeable" | "expired" | "server" };

const idSchema = z.number().int().positive();
const reasonSchema = z.string().trim().max(300).optional();

function refresh(locale: string) {
  revalidatePath(`/${locale}/admin/deposits`, "layout"); // Esperando pago y Guardados
  revalidatePath(`/${locale}/admin/appointments`, "layout"); // la Agenda y la Lista (/list)
  revalidatePath(`/${locale}/admin/koibox`); // la pestaña "Pendiente" de Koibox
}

// Recepción confirma que recibió el depósito. Queda guardado quién lo validó.
export async function validateDepositAction(appointmentId: number): Promise<StaffActionResult> {
  const locale = await getLocale();
  const { user } = await requireStaff(locale, "deposits.manage");
  if (!idSchema.safeParse(appointmentId).success) return { ok: false, error: "invalid" };

  try {
    const result = await markDepositPaid(appointmentId, new Date(), user.id);
    if (!result.ok) {
      const error =
        result.reason === "not_found"
          ? "notFound"
          : result.reason === "expired"
            ? "expired"
            : "notPending";
      return { ok: false, error };
    }
  } catch (error) {
    console.error("[appointments] validate", error);
    return { ok: false, error: "server" };
  }
  // La cita queda confirmada: se avisa a la clienta por correo y se cambia la etiqueta
  // en Koibox, las dos cosas después de responder
  after(() => sendAppointmentEmail(appointmentId, "confirmation"));
  after(async () => syncKoiboxChange(appointmentId, { kind: "deposit_paid" }, await loadSalonConfig()));
  refresh(locale);
  return { ok: true };
}

// El equipo cancela una cita (sin plazo mínimo). Queda quién, cuándo y el motivo opcional.
// keepDeposit: guardarle el depósito pagado para otra cita (si el salón usa depósitos guardados).
export async function cancelAppointmentAction(
  appointmentId: number,
  reason?: string,
  keepDeposit = false,
): Promise<StaffActionResult> {
  const locale = await getLocale();
  const { user } = await requireStaff(locale, "appointments.manage");
  const parsedReason = reasonSchema.safeParse(reason);
  if (!idSchema.safeParse(appointmentId).success || !parsedReason.success) {
    return { ok: false, error: "invalid" };
  }

  try {
    const config = await loadSalonConfig();
    const result = await cancelAppointment(
      appointmentId,
      toChangeOptions(config),
      "staff",
      new Date(),
      { userId: user.id, reason: parsedReason.data, keepDeposit: keepDeposit === true },
    );
    if (!result.ok) {
      return { ok: false, error: result.reason === "not_found" ? "notFound" : "notChangeable" };
    }
  } catch (error) {
    console.error("[appointments] cancel", error);
    return { ok: false, error: "server" };
  }
  after(() => sendAppointmentEmail(appointmentId, "cancellation"));
  after(async () =>
    syncKoiboxChange(
      appointmentId,
      { kind: "cancelled_by_staff", reason: parsedReason.data },
      await loadSalonConfig(),
    ),
  );
  refresh(locale);
  return { ok: true };
}

export type RefundActionResult =
  | { ok: true }
  | {
      ok: false;
      error: "invalid" | "notPaid" | "noKey" | "refundUnreachable" | "refundRejected" | "depositSaved" | "server";
      detail?: string;
    };

// Dirección o administración devuelve entero un pago con tarjeta. Solo queda como devuelto si
// Redsys lo confirma. La cita no se toca: si además hay que cancelarla, es otro botón.
export async function refundPaymentAction(paymentId: number): Promise<RefundActionResult> {
  const locale = await getLocale();
  const { user } = await requireStaff(locale, "payments.refund");
  if (!idSchema.safeParse(paymentId).success) return { ok: false, error: "invalid" };

  let appointmentId: number;
  try {
    const result = await refundPayment(paymentId, await loadSalonConfig(), { refundedBy: user.id });
    if (!result.ok) {
      const error =
        result.reason === "not_found" || result.reason === "not_paid"
          ? "notPaid"
          : result.reason === "deposit_saved"
            ? "depositSaved"
          : result.reason === "no_key"
            ? "noKey"
            : result.reason === "unreachable"
              ? "refundUnreachable"
              : "refundRejected";
      return { ok: false, error, detail: result.detail };
    }
    appointmentId = result.appointmentId;
  } catch (error) {
    console.error("[appointments] refund", error);
    return { ok: false, error: "server" };
  }
  // En Koibox: la nota de la devolución y fuera la etiqueta de pagado
  after(async () => syncKoiboxChange(appointmentId, { kind: "payments" }, await loadSalonConfig()));
  refresh(locale);
  return { ok: true };
}

export type KeepDepositResult =
  | { ok: true }
  | { ok: false; error: "invalid" | "notFound" | "notStarted" | "notEligible" | "alreadySaved" | "server" };

// La clienta paga en caja el servicio entero: se le guarda el depósito que ya pagó y se le avisa
// por correo. La cita no cambia (el cobro en sí se hace en Koibox).
export async function keepDepositAtTillAction(appointmentId: number): Promise<KeepDepositResult> {
  const locale = await getLocale();
  const { user } = await requireStaff(locale, "deposits.manage");
  if (!idSchema.safeParse(appointmentId).success) return { ok: false, error: "invalid" };

  try {
    const config = await loadSalonConfig();
    const result = await keepDepositAtTill(appointmentId, toSavedDepositOptions(config), user.id);
    if (!result.ok) {
      const error = (
        {
          disabled: "notEligible",
          not_found: "notFound",
          not_started: "notStarted",
          not_eligible: "notEligible",
          already_saved: "alreadySaved",
        } as const
      )[result.reason];
      return { ok: false, error };
    }
  } catch (error) {
    console.error("[appointments] keep deposit at till", error);
    return { ok: false, error: "server" };
  }
  after(() => sendAppointmentEmail(appointmentId, "deposit_saved"));
  // En Koibox: etiqueta «depósito guardado» y la nota con el importe y hasta cuándo vale
  after(async () => syncKoiboxChange(appointmentId, { kind: "payments" }, await loadSalonConfig()));
  refresh(locale);
  return { ok: true };
}

export type ResendResult =
  | { ok: true }
  | { ok: false; error: "invalid" | "notFound" | "notResendable" | "noEmail" | "sendFailed" };

// Reenvía el correo que corresponde al estado de la cita (confirmación, cancelación o, si falta
// el depósito, el enlace para pagarlo).
// Se espera a que termine para decirle a quien lo pulsa si salió bien.
export async function resendEmailAction(appointmentId: number): Promise<ResendResult> {
  const locale = await getLocale();
  await requireStaff(locale, "appointments.manage");
  if (!idSchema.safeParse(appointmentId).success) return { ok: false, error: "invalid" };

  const [row] = await db
    .select({ status: appointment.status, depositDueAt: appointment.depositDueAt })
    .from(appointment)
    .where(eq(appointment.id, appointmentId));
  if (!row) return { ok: false, error: "notFound" };

  const kind = resendKind(row.status);
  // Con el plazo vencido, el enlace ya no sirve para pagar
  if (!kind || isDepositOverdue(row, new Date())) return { ok: false, error: "notResendable" };
  if (kind === "deposit_pending" && !hasAppointmentPage(await loadSalonConfig())) {
    return { ok: false, error: "notResendable" };
  }

  const outcome = await sendAppointmentEmail(appointmentId, kind);
  refresh(locale);
  if (outcome.ok) return { ok: true };
  if (outcome.reason === "not_found") return { ok: false, error: "notFound" };
  if (outcome.reason === "no_email") return { ok: false, error: "noEmail" };
  return { ok: false, error: "sendFailed" };
}

export type KoiboxRetryResult =
  | { ok: true; done: boolean }
  | { ok: false; error: "invalid" | "disabled" | "notFound" | "server" }
  | { ok: false; error: "koibox"; message: string };

// Botón "Reintentar" de una cita: lo que haga falta en Koibox, decidido en el servidor
export async function retryKoiboxAction(appointmentId: number): Promise<KoiboxRetryResult> {
  const locale = await getLocale();
  await requireStaff(locale, "appointments.manage");
  if (!idSchema.safeParse(appointmentId).success) return { ok: false, error: "invalid" };

  const config = await loadSalonConfig();
  if (!writesToKoibox(config)) return { ok: false, error: "disabled" };

  try {
    const result = await retryKoiboxSync(appointmentId, config);
    if (result === null) return { ok: false, error: "notFound" };
    refresh(locale);
    return result.ok ? result : { ok: false, error: "koibox", message: result.message };
  } catch (error) {
    console.error("[appointments] reintentar Koibox", error);
    return { ok: false, error: "server" };
  }
}

export type KoiboxCheckActionResult =
  | { ok: true; change: KoiboxCheckChange }
  | { ok: false; error: "invalid" | "disabled" | "notFound" | "notLinked" | "notActive" | "slotTaken" | "server" }
  | { ok: false; error: "checkFailed"; message: string };

// «Comprobar en Koibox»: si recepción la anuló (o la borró) allí, se anula aquí y el hueco vuelve a
// la web; si la cambió de hora o de profesional, se cambia aquí y se avisa a la clienta; si la marcó
// como realizada o «no vino», igual aquí (sin correo).
// Lo mismo que hace el cron cada 15 minutos, para no esperarlo. El dinero no se toca.
export async function checkKoiboxAction(appointmentId: number): Promise<KoiboxCheckActionResult> {
  const locale = await getLocale();
  await requireStaff(locale, "appointments.manage");
  if (!idSchema.safeParse(appointmentId).success) return { ok: false, error: "invalid" };

  const config = await loadSalonConfig();
  if (!writesToKoibox(config)) return { ok: false, error: "disabled" };

  try {
    const result = await checkKoiboxAppointment(appointmentId, config, {
      apiFor: koiboxPanelApiFor(config),
      // Cambiada de hora en Koibox: «Tu cita ha cambiado», después de responder
      onMoved: async (id) => after(() => sendAppointmentEmail(id, "rescheduled")),
    });
    if (!result.ok) {
      if (result.reason === "koibox") return { ok: false, error: "checkFailed", message: result.message ?? "" };
      const error = (
        { not_found: "notFound", not_linked: "notLinked", not_active: "notActive", slot_taken: "slotTaken" } as const
      )[result.reason];
      return { ok: false, error };
    }
    if (result.change) refresh(locale);
    return result;
  } catch (error) {
    console.error("[appointments] comprobar en Koibox", error);
    return { ok: false, error: "server" };
  }
}

export type AdoptKoiboxActionResult =
  | { ok: true; appointmentId: number }
  | {
      ok: false;
      error:
        | "invalid" | "disabled" | "notFound" | "gone" | "staffUnlinked" | "locationUnknown"
        | "phoneNeeded" | "noName" | "slotTaken" | "server";
    }
  | { ok: false; error: "serviceUnlinked" | "serviceMismatch"; names: string }
  | { ok: false; error: "koibox"; message: string };

const adoptSchema = z.object({
  account: z.string().regex(/^[a-z][a-z0-9_-]{0,31}$/),
  koiboxAppointmentId: z.number().int().positive(),
  phone: z.string().trim().max(30).optional(),
});

// «Gestionar desde la app»: trae a nuestra base una cita creada en Koibox, enlazada a ella
// (lib/koibox-adopt.ts). Sin correo a la clienta.
export async function adoptKoiboxAction(input: {
  account: string;
  koiboxAppointmentId: number;
  phone?: string;
}): Promise<AdoptKoiboxActionResult> {
  const locale = await getLocale();
  await requireStaff(locale, "appointments.manage");
  const parsed = adoptSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };

  const config = await loadSalonConfig();
  if (!writesToKoibox(config) || !config.koibox.accounts[parsed.data.account]) return { ok: false, error: "disabled" };

  try {
    const result = await adoptKoiboxAppointment(
      { ...parsed.data, phone: parsed.data.phone || undefined },
      config,
      { apiFor: koiboxPanelApiFor(config) },
    );
    if (!result.ok) {
      if (result.reason === "service_unlinked" || result.reason === "service_mismatch") {
        return {
          ok: false,
          error: result.reason === "service_unlinked" ? "serviceUnlinked" : "serviceMismatch",
          names: (result.serviceNames ?? []).join(", "),
        };
      }
      const error = (
        {
          not_found: "notFound",
          gone: "gone",
          staff_unlinked: "staffUnlinked",
          location_unknown: "locationUnknown",
          phone_needed: "phoneNeeded",
          no_name: "noName",
          slot_taken: "slotTaken",
        } as const
      )[result.reason];
      return { ok: false, error };
    }
    refresh(locale);
    return { ok: true, appointmentId: result.appointmentId };
  } catch (error) {
    if (error instanceof KoiboxError) return { ok: false, error: "koibox", message: error.message };
    console.error("[appointments] traer de Koibox", error);
    return { ok: false, error: "server" };
  }
}

export type KoiboxRetryAllResult =
  | { ok: true; checked: number; fixed: number; failed: number; expired: number }
  | { ok: false; error: "disabled" | "server" };

// "Reintentar todo": lo mismo que hace el reintento automático cada 15 minutos
export async function retryAllKoiboxAction(): Promise<KoiboxRetryAllResult> {
  const locale = await getLocale();
  await requireStaff(locale, "appointments.manage");
  const config = await loadSalonConfig();
  if (!writesToKoibox(config)) return { ok: false, error: "disabled" };

  try {
    const s = await syncPendingKoibox(config);
    refresh(locale);
    if ("disabled" in s && s.disabled) return { ok: false, error: "disabled" };
    return { ok: true, checked: s.checked, fixed: s.fixed, failed: s.failed.length, expired: s.expired };
  } catch (error) {
    console.error("[appointments] reintentar todo Koibox", error);
    return { ok: false, error: "server" };
  }
}

// ---- Crear citas desde recepción ----

export type CreateStaffAppointmentResult =
  | (Extract<StaffBookingResult, { ok: true }> & { koibox: "synced" | "pending" | "none" })
  | Extract<StaffBookingResult, { ok: false }>
  // Koibox no la aceptó: la nuestra queda anulada (como en la web) y recepción elige otra hora
  | { ok: false; reason: "koibox_rejected" | "server" };

// Recepción crea una cita (varios servicios, duración propia, depósito a elegir).
// `sendEmail`: si queda confirmada, la confirmación; con enlace de pago, «Falta el depósito» con el
// enlace (la confirmación le llega al pagar o al validarlo, como en la web).
export async function createStaffAppointmentAction(
  input: unknown,
  sendEmail = true,
): Promise<CreateStaffAppointmentResult> {
  const locale = await getLocale();
  const { user } = await requireStaff(locale, "appointments.manage");

  try {
    const config = await loadSalonConfig();
    const result = await createStaffAppointment(input, config, { userId: user.id });
    if (!result.ok) return result;

    // Con Koibox, apuntarla allí antes de dar la cita por buena
    let koibox: "synced" | "pending" | "none" = "none";
    if (writesToKoibox(config)) {
      const pushed = await pushNewWebBooking(result.appointmentId, config);
      if (!pushed.ok) {
        refresh(locale);
        return { ok: false, reason: pushed.reason === "slot_taken" ? "slot_taken" : "koibox_rejected" };
      }
      koibox = pushed.synced ? "synced" : "pending";
    }

    const kind = result.status === "booked" ? "confirmation" : "deposit_pending";
    if (sendEmail && (kind === "confirmation" || hasAppointmentPage(config))) {
      const appointmentId = result.appointmentId;
      after(() => sendAppointmentEmail(appointmentId, kind));
    }
    refresh(locale);
    return { ...result, koibox };
  } catch (error) {
    console.error("[appointments] create from panel", error);
    return { ok: false, reason: "server" };
  }
}

// Con los depósitos que tiene guardados sin usar (vacío si el salón no los guarda)
export type PanelClientLookup =
  | (NonNullable<ClientLookup> & {
      saved: { id: number; amountCents: number; validFor: string | null; expiresAt: Date; collector: string | null }[];
    })
  | null;

// Al escribir el teléfono en «Nueva cita»: ¿ya es clienta?
export async function findClientByPhoneAction(phone: string): Promise<PanelClientLookup> {
  const locale = await getLocale();
  await requireStaff(locale, "appointments.manage");
  if (typeof phone !== "string") return null;
  const config = await loadSalonConfig();
  const found = await findClientByPhone(phone, config.phoneCountryCode);
  if (!found) return null;
  if (!config.booking.deposit.saved) return { ...found, saved: [] };
  const rows = await listSavedDeposits("available", { locale, now: new Date(), clientId: found.id });
  const several = hasSeveralCollectors(config);
  const { byId } = salonCollectors(config);
  return {
    ...found,
    saved: rows.map((r) => ({
      id: r.id,
      amountCents: r.amountCents,
      validFor: r.validFor,
      expiresAt: r.expiresAt,
      collector: several ? (byId.get(r.collector)?.label ?? r.collector) : null,
    })),
  };
}

const savedDepositQuery = z.object({
  phone: z.string().max(30),
  staffId: idSchema,
  serviceIds: z.array(idSchema).min(1).max(20),
});

// «Nueva cita»: ¿alguno de sus depósitos guardados paga el de estos servicios con esta profesional?
// Al crear la cita se vuelve a comprobar (lib/staff-booking.ts).
export async function savedDepositForAction(input: unknown): Promise<{ cents: number } | null> {
  const locale = await getLocale();
  await requireStaff(locale, "appointments.manage");
  const parsed = savedDepositQuery.safeParse(input);
  if (!parsed.success) return null;
  const config = await loadSalonConfig();
  if (!config.booking.deposit.saved) return null;
  const match = await savedDepositFor(parsed.data, config);
  return match && { cents: match.cents };
}

// ---- Mover una cita desde el panel (arrastrar, estirar o el formulario «Mover cita») ----

export type MoveStaffAppointmentResult = StaffMoveResult | { ok: false; reason: "server" };

// Recepción cambia la hora, la profesional y/o la duración. `notify`: mandarle a la clienta
// «Tu cita ha cambiado» (la casilla «Avisar a la clienta», marcada por defecto).
export async function moveStaffAppointmentAction(
  appointmentId: number,
  change: unknown,
  notify = true,
): Promise<MoveStaffAppointmentResult> {
  const locale = await getLocale();
  await requireStaff(locale, "appointments.manage");
  if (!idSchema.safeParse(appointmentId).success) {
    return { ok: false, reason: "invalid_input", issues: ["appointmentId"] };
  }

  let result: StaffMoveResult;
  try {
    result = await moveStaffAppointment(appointmentId, change, await loadSalonConfig());
  } catch (error) {
    console.error("[appointments] move from panel", error);
    return { ok: false, reason: "server" };
  }
  if (!result.ok) return result;

  // Koibox ya está hecho dentro; el correo, después de responder
  if (notify) after(() => sendAppointmentEmail(appointmentId, "rescheduled"));
  refresh(locale);
  return result;
}

export type CheckStaffMoveResult = StaffMovePreview | { ok: false; reason: "server" };

// «¿Mover la cita?»: comprueba el cambio sin hacerlo (avisos, choques, cambio de cuenta de Koibox)
export async function checkStaffMoveAction(appointmentId: number, change: unknown): Promise<CheckStaffMoveResult> {
  const locale = await getLocale();
  await requireStaff(locale, "appointments.manage");
  if (!idSchema.safeParse(appointmentId).success) {
    return { ok: false, reason: "invalid_input", issues: ["appointmentId"] };
  }
  try {
    return await previewStaffMove(appointmentId, change, await loadSalonConfig());
  } catch (error) {
    console.error("[appointments] check move from panel", error);
    return { ok: false, reason: "server" };
  }
}

// «Mover cita»: huecos libres de una profesional ese día, sin contar la cita que se mueve
export async function freeGapsAction(
  appointmentId: number,
  staffId: number,
  date: string,
): Promise<{ start: string; end: string }[]> {
  const locale = await getLocale();
  await requireStaff(locale, "appointments.manage");
  if (
    !idSchema.safeParse(appointmentId).success ||
    !idSchema.safeParse(staffId).success ||
    typeof date !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(date)
  ) {
    return [];
  }
  try {
    const gaps = await freeGapsFor(await loadSalonConfig(), {
      staffId,
      date,
      ignoreAppointmentId: appointmentId,
      now: new Date(),
    });
    return gaps.map((g) => ({ start: g.start.toISOString(), end: g.end.toISOString() }));
  } catch (error) {
    console.error("[appointments] free gaps", error);
    return [];
  }
}