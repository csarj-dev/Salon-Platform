import type { AgendaKoibox } from "./agenda-db";
import type { KoiboxSnapshot } from "./koibox/schedule";
import { cachedKoiboxSnapshot } from "./koibox/snapshot-cache";
import type { SalonConfig } from "./salon-config";

/**
 * Modo Koibox: la foto de cada cuenta para una semana (lunes a domingo), de la misma caché que
 * usa la web. Moverse entre días de esa semana no llama a Koibox (60 peticiones por minuto por
 * IP, para todas las cuentas juntas). Si una cuenta no responde, sus profesionales usan nuestro
 * horario y `down` dice cuáles (para el aviso, ver downAccountLabels).
 */
export async function loadAgendaKoibox(
  config: SalonConfig,
  week: { from: string; to: string },
): Promise<{ enabled: boolean; koibox?: AgendaKoibox; down: string[] }> {
  if (config.booking.availability !== "koibox") return { enabled: false, down: [] };

  const accounts = Object.keys(config.koibox.accounts);
  const results = await Promise.allSettled(accounts.map((a) => cachedKoiboxSnapshot(a, week.from, week.to)));
  const snapshots: Record<string, KoiboxSnapshot> = {};
  const down: string[] = [];
  results.forEach((r, i) => {
    if (r.status === "fulfilled") snapshots[accounts[i]] = r.value;
    else {
      down.push(accounts[i]);
      // Aviso, no error: la agenda ya lo dice en pantalla y sigue con nuestra base.
      // (Un console.error en el servidor sale como «Issue» en el modo desarrollo.)
      const why = r.reason instanceof Error ? r.reason.message : String(r.reason);
      console.warn(`[agenda] Koibox no respondió (${accounts[i]}): ${why}`);
    }
  });
  return { enabled: true, koibox: { accounts: config.koibox.accounts, snapshots }, down };
}

// Para el aviso de la agenda: el nombre de las cuentas que no respondieron y tienen a alguien en lo
// que se está viendo (una cuenta caída de otro local no molesta). Vacío = no hay que avisar.
export function downAccountLabels(
  config: Pick<SalonConfig, "koibox">,
  down: string[],
  shownAccounts: (string | null)[],
): string[] {
  const shown = new Set(shownAccounts);
  return down.filter((a) => shown.has(a)).map((a) => config.koibox.accounts[a]?.label ?? a);
}
