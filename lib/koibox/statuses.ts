import type { KoiboxTagRef } from "./types";

// Estados de una cita en Koibox (respuesta de soporte de Koibox, octubre 2026).
// Los números son los de Koibox; los nombres, nuestros.
export const KOIBOX_STATUS = {
  COMPLETED: 1, // Realizada
  PENDING: 2, // Pendiente
  CANCELLED: 3, // Anulada
  NO_SHOW: 4, // Perdida (no vino)
  CANCELLED_BY_CLIENT: 5, // Anulada por el usuario
  UNCONFIRMED: 6, // Sin confirmación: obsoleto según Koibox, no lo usamos
  IN_PROGRESS: 7, // En proceso
  COMPLIMENTARY: 8, // Bonificada
  DELETED: 9, // Eliminada
} as const;

export type KoiboxStatus = (typeof KOIBOX_STATUS)[keyof typeof KOIBOX_STATUS];

// Estados con los que la cita ya no ocupa el hueco
const FREES_SLOT = new Set<number>([
  KOIBOX_STATUS.CANCELLED,
  KOIBOX_STATUS.CANCELLED_BY_CLIENT,
  KOIBOX_STATUS.DELETED,
]);

export function freesSlot(status: number | null): boolean {
  return status !== null && FREES_SLOT.has(status);
}

// Estados de Koibox que cierran una cita: «realizada» y «perdida» (no vino). null = ninguno de los dos
export function finishedStatusFor(status: number | null): "completed" | "no_show" | null {
  if (status === KOIBOX_STATUS.COMPLETED) return "completed";
  if (status === KOIBOX_STATUS.NO_SHOW) return "no_show";
  return null;
}

// Etiquetas que pone la web en la cita de Koibox, para que recepción vea de un vistazo
// cómo está el pago. Una cita lleva como mucho una de estas a la vez.
// Es el nombre con el que se crean en Koibox (lo que ve recepción), por eso va en español.
export const WEB_TAG = {
  PAYMENT_PENDING: "Web · pago pendiente",
  DEPOSIT_PAID: "Web · depósito pagado",
  PAID_IN_FULL: "Web · pagada entera",
  DEPOSIT_SAVED: "Web · depósito guardado",
} as const;

export type WebTag = (typeof WEB_TAG)[keyof typeof WEB_TAG];

// Id de cada etiqueta de la web en una cuenta de Koibox. Cada cuenta tiene los suyos: se crean a
// mano una vez en Koibox (Agenda → Ajustes → Etiquetas) y se apuntan en el config.
// Una etiqueta sin id no se pone (las observaciones de la cita cuentan el pago igual).
export type KoiboxTagIds = Partial<Record<WebTag, number>>;

// Como van en el config del salón (koibox.accounts.<cuenta>.tags)
export type KoiboxTagConfig = {
  paymentPending?: number;
  depositPaid?: number;
  paidInFull?: number;
  depositSaved?: number;
};

export function tagIdsFrom(config: KoiboxTagConfig | undefined): KoiboxTagIds {
  const ids: KoiboxTagIds = {};
  if (config?.paymentPending) ids[WEB_TAG.PAYMENT_PENDING] = config.paymentPending;
  if (config?.depositPaid) ids[WEB_TAG.DEPOSIT_PAID] = config.depositPaid;
  if (config?.paidInFull) ids[WEB_TAG.PAID_IN_FULL] = config.paidInFull;
  if (config?.depositSaved) ids[WEB_TAG.DEPOSIT_SAVED] = config.depositSaved;
  return ids;
}

// Id de una etiqueta tal como la devuelve Koibox (un número o un objeto con id)
export function tagId(tag: KoiboxTagRef): number | null {
  if (typeof tag === "number") return Number.isInteger(tag) ? tag : null;
  return typeof tag?.id === "number" ? tag.id : null;
}

const tagIdList = (tags: KoiboxTagRef[] | undefined): number[] =>
  (tags ?? []).map(tagId).filter((id): id is number => id !== null);

const webTagIds = (ids: KoiboxTagIds) => new Set(Object.values(ids).filter((id): id is number => id !== undefined));

// Cambia la etiqueta de la web y conserva las que haya puesto el salón a mano.
// null: esa etiqueta no tiene id en esta cuenta, así que no se tocan las etiquetas.
export function withWebTag(current: KoiboxTagRef[] | undefined, next: WebTag, ids: KoiboxTagIds): number[] | null {
  const nextId = ids[next];
  if (nextId === undefined) return null;
  const ours = webTagIds(ids);
  return [...tagIdList(current).filter((id) => !ours.has(id)), nextId];
}

// Quita la etiqueta de la web (p. ej. si se devolvió el depósito) y conserva las del salón
export function withoutWebTag(current: KoiboxTagRef[] | undefined, ids: KoiboxTagIds): number[] {
  const ours = webTagIds(ids);
  return tagIdList(current).filter((id) => !ours.has(id));
}

// ¿Las mismas etiquetas, en el mismo orden? (para no mandar a Koibox un cambio que no cambia nada)
export function sameTags(current: KoiboxTagRef[] | undefined, next: number[]): boolean {
  const ids = tagIdList(current);
  return ids.length === next.length && ids.every((id, i) => id === next[i]);
}

// Texto de las observaciones de la cita en Koibox. Una línea por dato, para que recepción
// lo lea sin abrir nuestra app. `ref` es nuestro id de cita (para buscarla si hace falta).
export type AppointmentNoteInput = {
  ref: number;
  clientName: string;
  clientEmail?: string | null;
  lines?: string[]; // pagos, depósito guardado... (entregas siguientes)
};

export function buildAppointmentNotes(input: AppointmentNoteInput): string {
  const out = [`Reserva web #${input.ref}`, `Clienta: ${input.clientName}`];
  if (input.clientEmail) out.push(`Correo: ${input.clientEmail}`);
  for (const line of input.lines ?? []) {
    const clean = line.replace(/\s+/g, " ").trim();
    if (clean) out.push(clean);
  }
  return out.join("\n");
}