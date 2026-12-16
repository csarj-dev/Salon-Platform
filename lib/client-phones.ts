// Pone en el formato único (lib/phone.ts) los móviles de las clientas guardados antes y junta a
// las que eran la misma persona («641983016» y «+34641983016»). Lo usa db/client-phones.ts.
import { eq, inArray } from "drizzle-orm";
import { db } from "../db";
import { appointment, client, depositCode, depositCredit } from "../db/schema";
import type { ClientPhonePlan, ClientPhoneRow } from "./client-phones-plan";

export { planClientPhones, type ClientPhonePlan, type ClientPhoneRow } from "./client-phones-plan";

export async function loadClientPhones(): Promise<ClientPhoneRow[]> {
  return db
    .select({ id: client.id, name: client.name, phone: client.phone, email: client.email, consentAt: client.consentAt })
    .from(client);
}

// Todo junto o nada. Las citas, depósitos guardados y códigos pasan a la que se queda; su email,
// si no tenía, el de la más reciente que lo tenga; el consentimiento, el más antiguo.
// En la cita no cambia nada más: nombre y email de cada reserva van en la propia cita.
export async function applyClientPhones(plan: ClientPhonePlan): Promise<void> {
  await db.transaction(async (tx) => {
    for (const n of plan.normalize) {
      await tx.update(client).set({ phone: n.to }).where(eq(client.id, n.id));
    }
    for (const m of plan.merge) {
      const dropIds = m.drop.map((d) => d.id);
      await tx.update(appointment).set({ clientId: m.keep.id }).where(inArray(appointment.clientId, dropIds));
      await tx.update(depositCredit).set({ clientId: m.keep.id }).where(inArray(depositCredit.clientId, dropIds));
      await tx.update(depositCode).set({ clientId: m.keep.id }).where(inArray(depositCode.clientId, dropIds));
      const all = [m.keep, ...m.drop];
      const email = m.keep.email ?? [...m.drop].sort((a, b) => b.id - a.id).find((d) => d.email)?.email ?? null;
      const consents = all.flatMap((r) => (r.consentAt ? [r.consentAt.getTime()] : []));
      await tx.delete(client).where(inArray(client.id, dropIds));
      await tx
        .update(client)
        .set({ phone: m.phone, email, consentAt: consents.length > 0 ? new Date(Math.min(...consents)) : null })
        .where(eq(client.id, m.keep.id));
    }
  });
}
