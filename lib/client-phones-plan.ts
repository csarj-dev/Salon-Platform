// Qué hay que cambiar para dejar los móviles en el formato único (lib/phone.ts) y juntar a las
// clientas repetidas. Sin base de datos, para poder probarlo solo (lib/client-phones.ts lo aplica).
import { normalizePhone } from "./phone";

export type ClientPhoneRow = { id: number; name: string; phone: string; email: string | null; consentAt: Date | null };

export type ClientPhonePlan = {
  // Solo cambia el formato (no hay otra clienta con ese móvil)
  normalize: { id: number; from: string; to: string }[];
  // Varias clientas con el mismo móvil: se queda `keep` y las de `drop` se unen a ella
  merge: { phone: string; keep: ClientPhoneRow; drop: ClientPhoneRow[] }[];
};

export function planClientPhones(rows: ClientPhoneRow[], countryCode: string): ClientPhonePlan {
  const groups = new Map<string, ClientPhoneRow[]>();
  for (const r of rows) {
    const key = normalizePhone(r.phone, countryCode);
    groups.set(key, [...(groups.get(key) ?? []), r]);
  }
  const plan: ClientPhonePlan = { normalize: [], merge: [] };
  for (const [phone, group] of groups) {
    const sorted = [...group].sort((a, b) => a.id - b.id);
    if (sorted.length === 1) {
      if (sorted[0].phone !== phone) plan.normalize.push({ id: sorted[0].id, from: sorted[0].phone, to: phone });
      continue;
    }
    // Se queda la que ya tiene el formato bueno; si ninguna, la más antigua
    const keep = sorted.find((r) => r.phone === phone) ?? sorted[0];
    plan.merge.push({ phone, keep, drop: sorted.filter((r) => r.id !== keep.id) });
  }
  return plan;
}
