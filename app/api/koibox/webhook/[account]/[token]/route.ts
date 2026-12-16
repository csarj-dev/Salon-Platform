import { after } from "next/server";
import { revalidateTag } from "next/cache";
import { sendAppointmentEmail } from "@/lib/email/appointment-email";
import { handleKoiboxWebhook } from "@/lib/koibox-webhook";
import { writesToKoibox } from "@/lib/koibox-sync";
import { isKoiboxWebhookToken, koiboxWebhookAppointmentId } from "@/lib/koibox/webhook-token";
import { loadSalonConfig } from "@/lib/salon-config";

// Avisos de Koibox (webhooks «Cita nueva» y «Cita actualizada»), dados de alta con
// db/koibox-webhooks.ts:  POST /api/koibox/webhook/<cuenta>/<token>
// Se responde enseguida (Koibox no mira la respuesta) y el trabajo se hace después de responder.
// Si algo se pierde, el cron de cada 15 minutos lo recoge igual.
export async function POST(request: Request, ctx: { params: Promise<{ account: string; token: string }> }) {
  const { account, token } = await ctx.params;
  const secret = process.env.KOIBOX_WEBHOOK_SECRET;
  if (!secret) return Response.json({ error: "KOIBOX_WEBHOOK_SECRET no está configurado" }, { status: 503 });

  const config = await loadSalonConfig();
  // Cuenta desconocida o token que no es el suyo: como si la dirección no existiera
  if (!writesToKoibox(config) || !config.koibox.accounts[account] || !isKoiboxWebhookToken(account, token, secret)) {
    return new Response(null, { status: 404 });
  }

  let body: unknown = null;
  try {
    body = await request.json();
  } catch {
    // Sin cuerpo o no es JSON: se refresca la caché igualmente
  }
  const koiboxAppointmentId = koiboxWebhookAppointmentId(body);

  after(async () => {
    try {
      const r = await handleKoiboxWebhook(account, koiboxAppointmentId, config, {
        // Sin servir lo viejo: la próxima visita lee Koibox de nuevo
        refreshSnapshot: (a) => revalidateTag(`koibox-snapshot-${a}`, { expire: 0 }),
        onMoved: (id) => sendAppointmentEmail(id, "rescheduled", { config }),
      });
      if (r.kind === "checked" && !r.result.ok) {
        console.error(`[koibox] aviso de la cita ${koiboxAppointmentId} (${account}): ${r.result.reason} ${r.result.message ?? ""}`);
      }
    } catch (error) {
      console.error(`[koibox] aviso de la cita ${koiboxAppointmentId} (${account})`, error);
    }
  });

  return new Response(null, { status: 204 });
}
