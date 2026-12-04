// Qué se hace al recibir un aviso de Koibox (cita nueva o cambiada en una cuenta).
// El aviso solo es un timbre: no se fía de su contenido más allá del id de la cita.
// - Siempre: se invalida la foto en caché de esa cuenta, para que la web y la agenda vean ya la
//   cita nueva o cambiada (sin esperar los 2-5 minutos de la caché).
// - Si la cita es nuestra (enlazada): se comprueba en Koibox como con «Comprobar en Koibox»
//   (anulada: se anula aquí; cambiada de hora: se cambia aquí y se avisa a la clienta).
import { and, eq } from "drizzle-orm";
import { db } from "../db";
import { appointment } from "../db/schema";
import { checkKoiboxAppointment, type KoiboxCheckResult } from "./koibox-changes";
import type { KoiboxApiFor } from "./koibox-sync";
import type { SalonConfig } from "./salon-config";

export type KoiboxWebhookResult =
  | { kind: "ignored" } // sin id de cita
  | { kind: "not_ours"; koiboxAppointmentId: number } // creada en Koibox: solo se refresca la caché
  | { kind: "checked"; appointmentId: number; result: KoiboxCheckResult };

export async function handleKoiboxWebhook(
  account: string,
  koiboxAppointmentId: number | null,
  config: SalonConfig,
  opts: {
    apiFor?: KoiboxApiFor;
    now?: Date;
    // Invalidar la caché de la cuenta (en la ruta, revalidateTag); en los tests, un espía
    refreshSnapshot: (account: string) => void;
    onMoved?: (appointmentId: number) => Promise<unknown>;
  },
): Promise<KoiboxWebhookResult> {
  opts.refreshSnapshot(account);
  if (koiboxAppointmentId === null) return { kind: "ignored" };

  const [ours] = await db
    .select({ id: appointment.id })
    .from(appointment)
    .where(and(eq(appointment.koiboxAccount, account), eq(appointment.koiboxAppointmentId, koiboxAppointmentId)));
  if (!ours) return { kind: "not_ours", koiboxAppointmentId };

  const result = await checkKoiboxAppointment(ours.id, config, { apiFor: opts.apiFor, now: opts.now, onMoved: opts.onMoved });
  return { kind: "checked", appointmentId: ours.id, result };
}
