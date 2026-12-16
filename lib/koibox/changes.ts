// Cambios de hora hechos en Koibox: dónde está una cita según Koibox comparado con nuestra base.
// Lógica pura (lib/koibox-changes.ts lee y aplica).
import { DateTime } from "luxon";
import { refId, type KoiboxAppointment } from "./types";

// Dónde está la cita según Koibox, si es distinto de lo que tenemos.
// `staffFor`: nuestra profesional de esa usuaria de Koibox (null si no está enlazada: se deja la que
// tenía). Sin hora de fin en Koibox, se conserva la duración de aquí. Lógica pura.
export function koiboxMoveFor(
  row: { startsAt: Date; endsAt: Date; staffId: number },
  current: Pick<KoiboxAppointment, "fecha" | "hora_inicio" | "hora_fin" | "user">,
  zone: string,
  staffFor: (koiboxUserId: number) => number | null,
): { startsAt: Date; endsAt: Date; staffId: number } | null {
  const local = (hora: string) => DateTime.fromISO(`${current.fecha}T${hora}`, { zone });
  const start = local(current.hora_inicio);
  if (!start.isValid) return null;
  const end = current.hora_fin ? local(current.hora_fin) : start.plus(row.endsAt.getTime() - row.startsAt.getTime());
  if (!end.isValid || end <= start) return null;
  const koiboxUser = refId(current.user);
  const staffId = (koiboxUser !== null ? staffFor(koiboxUser) : null) ?? row.staffId;
  const to = { startsAt: start.toJSDate(), endsAt: end.toJSDate(), staffId };
  const same =
    to.startsAt.getTime() === row.startsAt.getTime() &&
    to.endsAt.getTime() === row.endsAt.getTime() &&
    to.staffId === row.staffId;
  return same ? null : to;
}

// Qué cambió recepción en Koibox: la hora (o el día), la profesional o las dos cosas (para la ficha).
// Sin la hora de fin o la profesional de antes, se cuenta solo lo que se sabe.
export function koiboxMoveKind(
  from: { startsAt: Date; endsAt?: Date; staffId?: number },
  to: { startsAt: Date; endsAt: Date; staffId: number },
): "time" | "staff" | "both" {
  const time =
    from.startsAt.getTime() !== to.startsAt.getTime() ||
    (from.endsAt !== undefined && from.endsAt.getTime() !== to.endsAt.getTime());
  const staff = from.staffId !== undefined && from.staffId !== to.staffId;
  return time && staff ? "both" : staff ? "staff" : "time";
}
