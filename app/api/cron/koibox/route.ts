import { isCronAuthorized } from "@/lib/cron-auth";
import { checkKoiboxSales } from "@/lib/koibox-sales";
import { syncPendingKoibox } from "@/lib/koibox-sync";
import { loadSalonConfig } from "@/lib/salon-config";

// Pone Koibox al día: libera los depósitos vencidos y reintenta lo que no llegó. Después lee las
// ventas de Koibox para el cuadre de los pagos web (solo lectura).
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
    return Response.json({ ...summary, sales });
  } catch (error) {
    console.error("[cron] koibox", error);
    return Response.json({ error: "Error al sincronizar con Koibox" }, { status: 500 });
  }
}