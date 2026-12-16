import { isCronAuthorized } from "@/lib/cron-auth";
import { sendAppointmentEmail } from "@/lib/email/appointment-email";
import { findKoiboxChanges } from "@/lib/koibox-changes";
import { checkKoiboxSales } from "@/lib/koibox-sales";
import { syncPendingKoibox } from "@/lib/koibox-sync";
import { loadSalonConfig } from "@/lib/salon-config";

// Pone Koibox al día. Primero lee lo que recepción cambió en Koibox en nuestras citas: las anuladas
// se anulan aquí (el hueco vuelve a la web) y las cambiadas de hora se cambian aquí (con correo a la
// clienta); después libera los depósitos vencidos y reintenta lo que no
// llegó; por último lee las ventas de Koibox para el cuadre de los pagos web (solo lectura).
// Lo llama el planificador cada 15 minutos, igual que el de recordatorios:
//   GET /api/cron/koibox   con la cabecera   Authorization: Bearer <CRON_SECRET>
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    return Response.json({ error: "CRON_SECRET no está configurado" }, { status: 503 });
  }
  if (!isCronAuthorized(request.headers.get("authorization"), secret)) {
    return Response.json({ error: "No autorizado" }, { status: 401 });
  }

  try {
    const config = await loadSalonConfig();
    // Antes que el reintento: así no se le llevan cambios a una cita que ya no existe allí.
    // Un fallo aquí no para lo demás: se cuenta y se sigue
    let changedInKoibox;
    try {
      const c = await findKoiboxChanges(config, {
        apply: true,
        // Un correo que falla no para el resto: sendAppointmentEmail lo deja apuntado como fallido
        onMoved: (id) => sendAppointmentEmail(id, "rescheduled", { config }),
      });
      for (const f of c.failed) console.error(`[cron] koibox cambios ${f.account}${f.id ? ` cita ${f.id}` : ""}: ${f.message}`);
      changedInKoibox = {
        checked: c.checked,
        cancelled: c.cancelled.map((f) => f.id),
        moved: c.moved.map((f) => f.id),
        finished: c.finished.map((f) => f.id),
        failed: c.failed.length,
      };
    } catch (error) {
      console.error("[cron] koibox cambios", error);
      changedInKoibox = { error: "No se pudieron leer los cambios de Koibox" };
    }
    const summary = await syncPendingKoibox(config);
    for (const f of summary.failed) console.error(`[cron] koibox cita ${f.id}: ${f.message}`);
    // Un fallo leyendo ventas no debe tapar lo de arriba: se cuenta y se sigue
    let sales;
    try {
      sales = await checkKoiboxSales(config);
      for (const f of sales.failed) console.error(`[cron] koibox ventas de ${f.account}: ${f.message}`);
    } catch (error) {
      console.error("[cron] koibox ventas", error);
      sales = { error: "No se pudieron leer las ventas" };
    }
    return Response.json({ ...summary, changedInKoibox, sales });
  } catch (error) {
    console.error("[cron] koibox", error);
    return Response.json({ error: "Error al sincronizar con Koibox" }, { status: 500 });
  }
}