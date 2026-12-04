// Pone Koibox al día a mano (lo mismo que hace el cron /api/cron/koibox):
//   npx tsx db/koibox-sync.ts            enseña lo pendiente, sin tocar nada
//   npx tsx db/koibox-sync.ts --apply    aplica aquí lo cambiado en Koibox (anuladas y cambiadas
//                                        de hora, con correo a la clienta), vence los depósitos
//                                        que tocan y lo lleva todo a Koibox
import "dotenv/config";
import { pgClient } from "./index";
import { formatDateTime } from "../lib/format";
import { sendAppointmentEmail } from "../lib/email/appointment-email";
import { findKoiboxChanges } from "../lib/koibox-changes";
import { findPendingKoiboxWork, syncPendingKoibox, writesToKoibox } from "../lib/koibox-sync";
import { loadSalonConfig } from "../lib/salon-config";

const WHAT: Record<string, string> = {
  push: "apuntarla en Koibox (mirando antes si ya está)",
  deposit_paid: "poner la etiqueta de depósito pagado",
  deposit_expired: "anularla: no pagó el depósito a tiempo",
  cancelled_by_staff: "anularla: la canceló el equipo",
  cancelled_by_client: "anularla: la canceló la clienta",
  moved: "cambiarla de hora en Koibox",
  cleanup: "anular la cita de la hora anterior (se cambió de hora)",
};

async function main() {
  const args = process.argv.slice(2);
  if (args.some((a) => a !== "--apply")) throw new Error("Uso: npx tsx db/koibox-sync.ts [--apply]");
  const config = await loadSalonConfig();
  if (!writesToKoibox(config)) {
    console.log('El salón no trabaja con Koibox (booking.availability no es "koibox"). Nada que hacer.');
    return;
  }

  const apply = args.includes("--apply");
  // Lo que recepción cambió en Koibox: con --apply se aplica aquí (anuladas: el hueco vuelve a la
  // web; cambiadas de hora: se cambian aquí y se avisa a la clienta; realizadas o «no vino»: igual aquí)
  const c = await findKoiboxChanges(config, {
    apply,
    onMoved: (id) => sendAppointmentEmail(id, "rescheduled", { config }),
  });
  const when = (d: Date) => formatDateTime(d, config.defaultLocale, config.timezone);
  for (const f of c.cancelled) {
    console.log(`#${f.id}  ${when(f.startsAt)}  ${f.clientName}  → anulada en Koibox (cita ${f.koiboxAppointmentId})${apply ? ": anulada aquí" : ""}`);
  }
  for (const f of c.moved) {
    console.log(`#${f.id}  ${when(f.startsAt)}  ${f.clientName}  → cambiada en Koibox al ${when(f.to.startsAt)}${apply ? ": cambiada aquí y avisada" : ""}`);
  }
  for (const f of c.finished) {
    const what = f.status === "no_show" ? "«no vino»" : "realizada";
    console.log(`#${f.id}  ${when(f.startsAt)}  ${f.clientName}  → ${what} en Koibox${apply ? ": marcada igual aquí" : ""}`);
  }
  for (const f of c.failed) console.log(`Koibox · cuenta "${f.account}"${f.id ? ` · cita #${f.id}` : ""}: ${f.message}`);

  if (!apply) {
    const pending = await findPendingKoiboxWork();
    const changes = c.cancelled.length + c.moved.length + c.finished.length;
    if (pending.length === 0 && changes === 0) console.log("Koibox está al día.");
    for (const p of pending) {
      const what = WHAT[p.work.kind === "change" ? p.work.change.kind : p.work.kind];
      console.log(`#${p.id}  ${formatDateTime(p.startsAt, config.defaultLocale, config.timezone)}  ${p.clientName}  → ${what}`);
      if (p.lastError) console.log(`      último error: ${p.lastError}`);
    }
    console.log("\nLos depósitos que venzan ahora se añaden al aplicar. Para aplicarlo: npx tsx db/koibox-sync.ts --apply");
    return;
  }

  const s = await syncPendingKoibox(config);
  console.log(`Depósitos vencidos: ${s.expired}. Pendientes: ${s.checked}, arreglados: ${s.fixed}, fallidos: ${s.failed.length}.`);
  for (const f of s.failed) console.log(`  #${f.id}: ${f.message}`);
  if (s.failed.length > 0) process.exitCode = 1;
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => pgClient.end());