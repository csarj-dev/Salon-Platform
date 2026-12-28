// Citas creadas desde el panel (recepción). Diferencias con la reserva web (lib/booking.ts):
// - varios servicios seguidos, y la duración la pone recepción (de 5 en 5 min; el precio no cambia);
// - el depósito lo decide recepción: enlace de pago (pendiente, con plazo), ya pagado, uno que la
//   clienta tenga guardado o sin depósito.
//   El importe sigue la regla del salón: uno por categoría (resolveServices → depositForServices);
// - sin antelación mínima ni días máximos;
// - si se pisa con otra cita no se guarda; fuera de turno, en una ausencia o un bloqueo, solo si
//   recepción lo confirma (`force`).
// Lo que comparte con la web (servicios, clienta, guardar) está en lib/appointment-create.ts.
// Koibox y el correo los hace la acción del panel, después de guardar (como la web).
import { and, asc, count, eq, inArray, notInArray } from "drizzle-orm";
import { z } from "zod";
import { db } from "../db";
import { appointment, client, staff } from "../db/schema";
import { insertAppointment, resolveServices, upsertClient } from "./appointment-create";
import { KoiboxUnavailableError, type SnapshotLoader } from "./availability-koibox";
import { isSlotConflict } from "./booking";
import { DURATION_MAX_MIN, DURATION_STEP_MIN, SERVICES_MAX } from "./booking-catalog";
import { clientDataSchema } from "./booking-schema";
import { collectorForStaff } from "./collectors-db";
import { depositDueAt } from "./deposit";
import { depositPartsFor, matchSavedDeposits, spendDeposits } from "./deposit-credits";
import { phoneLookupKeys } from "./phone";
import type { SalonConfig } from "./salon-config";
import type { SlotClash, SlotWarning } from "./slot-check";
import { checkStaffSlot } from "./staff-slot";

// Los límites viven en booking-catalog.ts (sin base de datos), para que el panel los use también
export { DURATION_MAX_MIN, DURATION_STEP_MIN, SERVICES_MAX };

const STEP_MS = DURATION_STEP_MIN * 60_000;

export const staffBookingSchema = z.object({
  locationId: z.number().int().positive(),
  staffId: z.number().int().positive(),
  // En el orden en que se hacen. El primero es el servicio principal de la cita.
  serviceIds: z
    .array(z.number().int().positive())
    .min(1)
    .max(SERVICES_MAX)
    .refine((ids) => new Set(ids).size === ids.length, "Hay un servicio repetido"),
  startsAt: z.coerce.date().refine((d) => d.getTime() % STEP_MS === 0, "La hora va de 5 en 5 minutos"),
  durationMin: z
    .number()
    .int()
    .min(DURATION_STEP_MIN)
    .max(DURATION_MAX_MIN)
    .refine((m) => m % DURATION_STEP_MIN === 0, "La duración va de 5 en 5 minutos"),
  source: z.enum(["phone", "whatsapp"]).default("phone"),
  client: clientDataSchema,
  // link = mandarle el enlace de pago (queda pendiente con su plazo); paid = ya lo ha pagado;
  // saved = con un depósito que tiene guardado; none = sin depósito
  deposit: z.enum(["link", "paid", "saved", "none"]),
  // Seguir aunque caiga fuera de turno, en una ausencia o un bloqueo (recepción ya vio el aviso)
  force: z.boolean().default(false),
});

export type StaffBookingInput = z.input<typeof staffBookingSchema>;

export type StaffBookingResult =
  | {
      ok: true;
      appointmentId: number;
      status: "booked" | "pending_deposit";
      deposit: { cents: number; dueAt: Date | null } | null; // dueAt solo si está pendiente
    }
  | { ok: false; reason: "invalid_input"; issues: string[] }
  | { ok: false; reason: "staff_unavailable" } // no existe o no está activa
  | { ok: false; reason: "service_not_offered" | "service_not_done"; serviceNames: string[] }
  | { ok: false; reason: "clash"; clash: SlotClash }
  | { ok: false; reason: "needs_confirmation"; warnings: SlotWarning[] }
  | { ok: false; reason: "saved_deposit_gone" } // no tiene uno que valga (o se acaba de usar)
  | { ok: false; reason: "slot_taken" } // otra cita se quedó el hueco en ese mismo instante
  | { ok: false; reason: "koibox_unavailable" };

// El depósito guardado se usó en otra reserva un instante antes: se deshace la transacción
class SavedDepositGone extends Error {}

export async function createStaffAppointment(
  raw: unknown,
  config: SalonConfig,
  opts: { userId: string; now?: Date; loadFresh?: SnapshotLoader },
): Promise<StaffBookingResult> {
  const now = opts.now ?? new Date();
  const parsed = staffBookingSchema.safeParse(raw);
  if (!parsed.success) {
    return {
      ok: false,
      reason: "invalid_input",
      issues: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`),
    };
  }
  const input = parsed.data;

  // 1. La profesional existe y está activa
  const [member] = await db.select({ active: staff.active }).from(staff).where(eq(staff.id, input.staffId));
  if (!member?.active) return { ok: false, reason: "staff_unavailable" };

  // 2. Los servicios: existen, el local los ofrece y la profesional los hace
  const resolved = await resolveServices({
    locationId: input.locationId,
    staffId: input.staffId,
    serviceIds: input.serviceIds,
  });
  if (!resolved.ok) {
    if (resolved.reason === "unknown_service") {
      return { ok: false, reason: "invalid_input", issues: ["serviceIds: algún servicio no existe"] };
    }
    return resolved;
  }

  // 3. ¿Cabe a esa hora? (con la duración que puso recepción, no la suma)
  const endsAt = new Date(input.startsAt.getTime() + input.durationMin * 60_000);
  let check;
  try {
    check = await checkStaffSlot({
      staffId: input.staffId,
      locationId: input.locationId,
      startsAt: input.startsAt,
      endsAt,
      config,
      now,
      loadFresh: opts.loadFresh,
    });
  } catch (error) {
    if (error instanceof KoiboxUnavailableError) return { ok: false, reason: "koibox_unavailable" };
    throw error;
  }
  if (!check) return { ok: false, reason: "staff_unavailable" };
  if (check.clash) return { ok: false, reason: "clash", clash: check.clash };
  if (check.warnings.length > 0 && !input.force) {
    return { ok: false, reason: "needs_confirmation", warnings: check.warnings };
  }

  // 4. Depósito, según lo que eligió recepción
  const depositCents = input.deposit === "none" ? null : resolved.depositCents;
  const pending = input.deposit === "link" && depositCents !== null;
  // Con uno guardado, el depósito ya está pagado. Se busca aquí, no se fía de lo que diga la pantalla
  const withSaved = input.deposit === "saved" && depositCents !== null;
  const saved = withSaved
    ? await savedDepositFor(
        { phone: input.client.phone, staffId: input.staffId, serviceIds: input.serviceIds },
        config,
        now,
      )
    : null;
  if (withSaved && !saved) return { ok: false, reason: "saved_deposit_gone" };
  const paid = (input.deposit === "paid" || withSaved) && depositCents !== null;
  const dueAt = pending ? depositDueAt(now, input.startsAt, config.booking.deposit.holdHours) : null;

  // 5. Clienta, cita y servicios juntos o nada
  try {
    const created = await db.transaction(async (tx) => {
      const { clientId, email } = await upsertClient(tx, input.client, { now, consent: false, phoneCountryCode: config.phoneCountryCode });
      const row = await insertAppointment(
        tx,
        {
          clientId,
          clientName: input.client.name,
          clientEmail: email,
          staffId: input.staffId,
          locationId: input.locationId,
          startsAt: input.startsAt,
          endsAt,
          priceAppliedCents: resolved.priceCents,
          source: input.source,
          status: pending ? "pending_deposit" : "booked",
          depositCents: pending || paid ? depositCents : null,
          depositDueAt: dueAt,
          depositPaidAt: paid ? now : null,
          depositValidatedBy: paid ? opts.userId : null,
        },
        resolved.lines,
        now,
      );
      if (saved && !(await spendDeposits(tx, saved.creditIds, row.id, now))) throw new SavedDepositGone();
      return row;
    });

    return {
      ok: true,
      appointmentId: created.id,
      status: pending ? "pending_deposit" : "booked",
      deposit: pending || paid ? { cents: depositCents!, dueAt } : null,
    };
  } catch (error) {
    if (error instanceof SavedDepositGone) return { ok: false, reason: "saved_deposit_gone" };
    // 23P01 = exclusion_violation: otra cita se quedó el hueco un instante antes
    if (isSlotConflict(error)) return { ok: false, reason: "slot_taken" };
    throw error;
  }
}

// ---- Usar un depósito guardado ----

// Los depósitos guardados con los que esta clienta puede pagar el depósito de estos servicios con esta
// profesional (misma categoría y mismo cobrador). null = ninguno que lo cubra entero.
// Sin código ni mirar el correo, al revés que en la web: recepción ya sabe con quién habla.
export async function savedDepositFor(
  q: { phone: string; staffId: number; serviceIds: number[] },
  config: SalonConfig,
  now: Date = new Date(),
): Promise<{ creditIds: number[]; cents: number } | null> {
  const known = await findClientByPhone(q.phone, config.phoneCountryCode);
  if (!known) return null;
  const [collector, parts] = await Promise.all([
    collectorForStaff(q.staffId, config),
    depositPartsFor(q.serviceIds),
  ]);
  return matchSavedDeposits(known.id, parts, collector.id, null, now);
}

// ---- Buscar a la clienta por teléfono (al empezar a escribirlo en «Nueva cita») ----

export type ClientLookup = { id: number; name: string; email: string | null; appointments: number } | null;

const phoneSchema = clientDataSchema.shape.phone;

// Con el prefijo del salón la encuentra escriba el móvil como lo escriba (lib/phone.ts)
export async function findClientByPhone(raw: string, phoneCountryCode?: string): Promise<ClientLookup> {
  const parsed = phoneSchema.safeParse(raw);
  if (!parsed.success) return null;
  const keys = phoneCountryCode ? phoneLookupKeys(parsed.data, phoneCountryCode) : [parsed.data];
  const matches = await db
    .select({ id: client.id, name: client.name, email: client.email, phone: client.phone })
    .from(client)
    .where(inArray(client.phone, keys))
    .orderBy(asc(client.id));
  const best = matches.find((c) => c.phone === keys[0]) ?? matches[0];
  const found = best && { id: best.id, name: best.name, email: best.email };
  if (!found) return null;
  // Citas que tuvo o tiene (las canceladas y caducadas no cuentan)
  const [row] = await db
    .select({ n: count() })
    .from(appointment)
    .where(and(eq(appointment.clientId, found.id), notInArray(appointment.status, ["cancelled", "expired"])));
  return { ...found, appointments: row?.n ?? 0 };
}