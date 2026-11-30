// Qué se manda a Koibox por cada reserva web y por cada cambio posterior.
// Lógica pura: sin red ni base de datos. Quien llama (lib/koibox-sync.ts) hace las peticiones.
import { DateTime } from "luxon";
import { formatPrice } from "../format";
import { withNoteLines, type PaymentNotes } from "./payment-notes";
import {
  KOIBOX_STATUS, WEB_TAG, buildAppointmentNotes, freesSlot, sameTags, withWebTag, withoutWebTag, type KoiboxTagIds,
} from "./statuses";
import { refId, type KoiboxAppointment, type KoiboxAppointmentInput, type KoiboxAppointmentPatch } from "./types";

// Una cita de nuestra base, ya con sus ids de Koibox resueltos
export type WebBooking = {
  ref: number; // nuestro id de cita
  serviceName: string; // con varios servicios, unidos: "Laminado de cejas + Diseño de cejas"
  startsAt: Date;
  endsAt: Date;
  zone: string; // zona horaria del salón: Koibox guarda fecha y hora locales
  koiboxUserId: number;
  koiboxClientId: number;
  koiboxServiceIds: number[]; // en el orden en que se hacen
  clientName: string;
  clientEmail: string | null;
  // Depósito pendiente de pago, si lo lleva. `collector`: a quién se paga (solo si cobra más de una)
  deposit: { cents: number; currency: string; dueAt: Date; collector?: string | null } | null;
  // Lo que ya se sabe de sus pagos (p. ej. pagada con un depósito guardado, o al cambiarla de hora)
  payments?: PaymentNotes;
  // Ids de las etiquetas de la web en su cuenta de Koibox (sin id, la cita va sin etiqueta)
  tagIds?: KoiboxTagIds;
};

// Primera línea de las notas: con ella se reconoce una cita nuestra en Koibox
export const webRefLine = (ref: number) => `Reserva web #${ref}`;

export function toKoiboxAppointment(b: WebBooking): KoiboxAppointmentInput {
  const start = DateTime.fromJSDate(b.startsAt, { zone: b.zone });
  const end = DateTime.fromJSDate(b.endsAt, { zone: b.zone });
  const lines: string[] = [];
  if (b.deposit) {
    const due = DateTime.fromJSDate(b.deposit.dueAt, { zone: b.zone }).toFormat("dd/MM HH:mm");
    const to = b.deposit.collector ? ` (cobra ${b.deposit.collector})` : "";
    lines.push(`Depósito ${formatPrice(b.deposit.cents, "es-ES", b.deposit.currency)}${to} pendiente de pago hasta el ${due}`);
  }
  lines.push(...(b.payments?.lines ?? []));
  const paidTag = b.payments?.tag && b.payments.tag !== "remove" ? b.payments.tag : null;
  const tag = b.deposit ? WEB_TAG.PAYMENT_PENDING : paidTag;
  const tagId = tag ? b.tagIds?.[tag] : undefined;
  return {
    titulo: b.serviceName,
    fecha: start.toFormat("yyyy-MM-dd"),
    hora_inicio: start.toFormat("HH:mm:ss"),
    hora_fin: end.toFormat("HH:mm:ss"),
    user: b.koiboxUserId,
    cliente: b.koiboxClientId,
    servicios: b.koiboxServiceIds,
    // "Pendiente" es el estado normal de una cita que aún no ha llegado
    estado: KOIBOX_STATUS.PENDING,
    notas: buildAppointmentNotes({ ref: b.ref, clientName: b.clientName, clientEmail: b.clientEmail, lines }),
    tags: tagId !== undefined ? [tagId] : [],
  };
}

// Cosas que le pasan a la cita en nuestra web después de reservarla
export type WebChange =
  | { kind: "deposit_paid" }
  // Algo de sus pagos cambió (devolución, depósito guardado...): notas y etiqueta al día
  | { kind: "payments" }
  | { kind: "deposit_expired" } // venció el plazo sin pagar
  | { kind: "cancelled_by_client" }
  | { kind: "cancelled_by_staff"; reason?: string | null }
  // Cambio de hora: esta se anula y se crea otra en Koibox (con la misma referencia web,
  // porque en nuestra base sigue siendo la misma cita). `by`: quién la cambió (por defecto, la web).
  | { kind: "moved"; startsAt: Date; zone: string; by?: MovedBy };

// Quién cambió la cita de hora, para la nota que queda en Koibox
export type MovedBy = "web" | "panel";

// El PATCH que toca en Koibox, mirando cómo está ahora la cita allí.
// null = no hay nada que cambiar (p. ej. ya estaba anulada: así repetir no hace daño).
// `payments`: lo que deben contar las notas y la etiqueta de sus pagos (lib/koibox/payment-notes.ts)
// `tagIds`: ids de las etiquetas de la web en la cuenta de la cita (sin ellos no se tocan las etiquetas)
export function koiboxPatchFor(
  change: WebChange,
  current: KoiboxAppointment,
  payments?: PaymentNotes,
  tagIds: KoiboxTagIds = {},
): KoiboxAppointmentPatch | null {
  const alreadyFree = freesSlot(refId(current.estado));
  const addNote = (line: string) => {
    const notes = [current.notas?.trim(), line].filter(Boolean).join("\n");
    return (payments && withNoteLines(notes, payments.lines)) ?? notes;
  };
  // Ya anulada allí: no se vuelve a anular, pero se apunta lo de sus pagos si falta
  const notesOnly = (): KoiboxAppointmentPatch | null => {
    const notas = payments ? withNoteLines(current.notas, payments.lines) : null;
    return notas !== null ? { notas } : null;
  };

  switch (change.kind) {
    case "deposit_paid":
    case "payments": {
      // «Depósito pagado» pone su etiqueta aunque no haya datos de los pagos (validado a mano)
      const tag = payments?.tag ?? (change.kind === "deposit_paid" ? WEB_TAG.DEPOSIT_PAID : null);
      const patch: KoiboxAppointmentPatch = {};
      // Una cita anulada en Koibox no cambia de etiqueta, pero sí apunta lo que pase con el dinero
      if (!alreadyFree && tag) {
        const next = tag === "remove" ? withoutWebTag(current.tags, tagIds) : withWebTag(current.tags, tag, tagIds);
        if (next && !sameTags(current.tags, next)) patch.tags = next;
      }
      const notas = payments ? withNoteLines(current.notas, payments.lines) : null;
      if (notas !== null) patch.notas = notas;
      return patch.tags || patch.notas ? patch : null;
    }
    case "deposit_expired":
      if (alreadyFree) return null;
      return { estado: KOIBOX_STATUS.CANCELLED, notas: addNote("Anulada: no se pagó el depósito a tiempo") };
    case "cancelled_by_client":
      if (alreadyFree) return notesOnly();
      return { estado: KOIBOX_STATUS.CANCELLED_BY_CLIENT, notas: addNote("Anulada por la clienta desde la web") };
    case "cancelled_by_staff": {
      if (alreadyFree) return notesOnly();
      const reason = change.reason?.replace(/\s+/g, " ").trim();
      return {
        estado: KOIBOX_STATUS.CANCELLED,
        notas: addNote(reason ? `Anulada desde el panel: ${reason}` : "Anulada desde el panel"),
      };
    }
    case "moved":
      if (alreadyFree) return null;
      return {
        estado: KOIBOX_STATUS.CANCELLED,
        notas: addNote(
          `Cambiada de hora desde ${change.by === "panel" ? "el panel" : "la web"} al ${DateTime.fromJSDate(change.startsAt, { zone: change.zone }).toFormat("dd/MM HH:mm")}`,
        ),
      };
  }
}

// Busca entre las citas de Koibox la que creamos para nuestra cita `ref` (por la primera
// línea de las notas). Sirve para no duplicarla al reintentar. Las anuladas no cuentan.
export function findWebAppointment(list: KoiboxAppointment[], ref: number): KoiboxAppointment | null {
  const line = webRefLine(ref);
  return (
    list.find((a) => !freesSlot(refId(a.estado)) && (a.notas ?? "").split("\n")[0].trim() === line) ?? null
  );
}