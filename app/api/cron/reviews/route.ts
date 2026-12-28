import { isCronAuthorized } from "@/lib/cron-auth";
import { sendReviewRequests } from "@/lib/email/review-requests";

// Pide la valoración de las citas de ayer. Lo llama un planificador una vez al día o más a menudo
// (cada cita recibe un solo correo; de noche no manda nada, ver lib/review-rules.ts):
//   GET /api/cron/reviews   con la cabecera   Authorization: Bearer <CRON_SECRET>
// Vercel añade esa cabecera solo si existe la variable de entorno CRON_SECRET.
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    return Response.json({ error: "CRON_SECRET no está configurado" }, { status: 503 });
  }
  if (!isCronAuthorized(request.headers.get("authorization"), secret)) {
    return Response.json({ error: "No autorizado" }, { status: 401 });
  }

  try {
    const summary = await sendReviewRequests(new Date());
    return Response.json(summary);
  } catch (error) {
    console.error("[cron] reviews", error);
    return Response.json({ error: "Error al pedir las valoraciones" }, { status: 500 });
  }
}