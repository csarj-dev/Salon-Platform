import { isCronAuthorized } from "@/lib/cron-auth";
import { findKoiboxCancellations } from "@/lib/koibox-cancellations";
import { checkKoiboxSales } from "@/lib/koibox-sales";
import { syncPendingKoibox } from "@/lib/koibox-sync";
import { loadSalonConfig } from "@/lib/salon-config";

// Pone Koibox al día. Primero lee las citas web que recepción anuló en Koibox (y las anula aquí, para
// que el hueco vuelva a salir en la web); después libera los depósitos vencidos y reintenta lo que no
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
    let cancelledInKoibox;
    try {
      const c = await findKoiboxCancellations(config, { apply: true });
      for (const f of c.failed) console.error(`[cron] koibox anulaciones de ${f.account}: ${f.message}`);
      cancelledInKoibox = { checked: c.checked, cancelled: c.found.map((f) => f.id), failed: c.failed.length };
    } catch (error) {
      console.error("[cron] koibox anulaciones", error);
      cancelledInKoibox = { error: "No se pudieron leer las anulaciones" };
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
    return Response.json({ ...summary, cancelledInKoibox, sales });
  } catch (error) {
    console.error("[cron] koibox", error);
    return Response.json({ error: "Error al sincronizar con Koibox" }, { status: 500 });
  }
}