// Condiciones del depósito («no se devuelve si…»): el texto de la casilla y guardar que la aceptó.
// En la reserva web las acepta al reservar (lib/booking.ts). Si la cita la creó recepción, las acepta
// en la página de su cita, antes de pagar con tarjeta.
import { and, eq, isNotNull, isNull } from "drizzle-orm";
import { db } from "../db";
import { appointment } from "../db/schema";
import { formatPrice } from "./format";
import type { SalonConfig } from "./salon-config";

type TermsTranslator = (
  key: "depositTermsStrong" | "depositTermsRest" | "depositTermsRestSaved",
  values?: Record<string, string | number>,
) => string;

// El mismo texto que ve en la casilla, con el importe real: es el que se guarda con la cita.
// `tb`: las traducciones de «Booking». En dos partes, porque la primera va en negrita.
export function depositTermsParts(
  tb: TermsTranslator,
  cents: number,
  locale: string,
  config: Pick<SalonConfig, "currency" | "booking">,
): { strong: string; rest: string } {
  return {
    strong: tb("depositTermsStrong", { amount: formatPrice(cents, locale, config.currency) }),
    rest: config.booking.deposit.saved
      ? tb("depositTermsRestSaved", { hours: config.booking.cancellationNoticeHours })
      : tb("depositTermsRest"),
  };
}

// Guarda cuándo aceptó y el texto exacto. Solo si aún espera el depósito y no las había aceptado
// (la primera aceptación es la que vale).
export async function acceptDepositTerms(appointmentId: number, text: string, now: Date = new Date()): Promise<void> {
  await db
    .update(appointment)
    .set({ depositTermsAcceptedAt: now, depositTermsText: text })
    .where(
      and(
        eq(appointment.id, appointmentId),
        eq(appointment.status, "pending_deposit"),
        isNotNull(appointment.depositCents),
        isNull(appointment.depositTermsAcceptedAt),
      ),
    );
}
