// Reglas de las valoraciones. Lógica pura: no toca la base de datos ni la red.

export const REVIEW_VISIBILITIES = ["web", "anonymous", "private"] as const;
export type ReviewVisibility = (typeof REVIEW_VISIBILITIES)[number];
export const HIDE_REASONS = ["insults", "personal_data"] as const;
export type HideReason = (typeof HIDE_REASONS)[number];

export const REVIEW_TEXT_MAX = 600;
// Días que vale el enlace desde que se manda el correo (al día siguiente de la cita)
export const REVIEW_LINK_DAYS = 30;

const DAY_MS = 86_400_000;

// ¿Puede la clienta escribir, cambiar o borrar su valoración ahora?
export function reviewLinkState(
  appt: { status: string; endsAt: Date; reviewAskedAt: Date | null },
  now: Date,
): "open" | "not_yet" | "closed" {
  if (appt.status !== "completed") return "not_yet";
  const from = appt.reviewAskedAt ?? new Date(appt.endsAt.getTime() + DAY_MS);
  return now.getTime() <= from.getTime() + REVIEW_LINK_DAYS * DAY_MS ? "open" : "closed";
}

export type ReviewInput = { stars: number; comment: string | null; visibility: ReviewVisibility };

// Lo que llega del formulario, comprobado. null = no vale.
export function parseReviewInput(raw: unknown): ReviewInput | null {
  if (typeof raw !== "object" || raw === null) return null;
  const { stars, comment, visibility } = raw as Record<string, unknown>;
  if (typeof stars !== "number" || !Number.isInteger(stars) || stars < 1 || stars > 5) return null;
  const place = REVIEW_VISIBILITIES.find((v) => v === visibility);
  if (!place) return null;
  if (comment !== null && comment !== undefined && typeof comment !== "string") return null;
  const text = cleanText(comment ?? "");
  if (text === undefined) return null;
  return { stars, comment: text, visibility: place };
}

// Texto libre: sin espacios sobrantes. null = vacío; undefined = demasiado largo.
// La base de datos cuenta caracteres, no unidades UTF-16 (un emoji es uno).
export function cleanText(raw: string): string | null | undefined {
  const text = raw.replaceAll("\r\n", "\n").replaceAll("\0", "").trim();
  if (text === "") return null;
  return Array.from(text).length > REVIEW_TEXT_MAX ? undefined : text;
}

// ?stars=4 del correo. Cualquier otra cosa, sin elegir.
export function starsFromQuery(value: unknown): number | null {
  return typeof value === "string" && /^[1-5]$/.test(value) ? Number(value) : null;
}

// «Laura Gómez Ruiz» → «Laura G.»: en la web nunca sale el apellido entero
export function publicName(name: string): string {
  const [first = "", second] = name.trim().split(/\s+/);
  const initial = second ? Array.from(second)[0]?.toUpperCase() : undefined;
  return initial ? `${first} ${initial}.` : first;
}
