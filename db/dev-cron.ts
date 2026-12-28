// Solo para desarrollo: hace de planificador en local. Llama a los crons cada pocos minutos,
// igual que Vercel en producción (vercel.json), para que los cambios de Koibox los recordatorios
// y los correos de valoración lleguen solos mientras se prueba.
//   npm run dev:cron                 cada 2 minutos, contra http://localhost:3000
//   npm run dev:cron -- --every 5    cada 5 minutos
// Lee CRON_SECRET de .env (no lo enseña). Con el servidor en marcha (npm run dev) en otra terminal.
import "dotenv/config";

const ROUTES = ["/api/cron/koibox", "/api/cron/reminders", "/api/cron/reviews"];

function option(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i === -1 ? undefined : process.argv[i + 1];
}

async function tick(base: string, secret: string) {
  const time = new Date().toLocaleTimeString("es-ES");
  for (const route of ROUTES) {
    try {
      const res = await fetch(`${base}${route}`, { headers: { Authorization: `Bearer ${secret}` } });
      const text = await res.text();
      console.log(`[${time}] ${route} → ${res.status} ${text.slice(0, 300)}`);
    } catch (error) {
      console.log(`[${time}] ${route} → no responde (${error instanceof Error ? error.message : String(error)})`);
    }
  }
}

async function main() {
  const secret = process.env.CRON_SECRET;
  if (!secret) throw new Error("Falta CRON_SECRET en .env");
  const base = (process.env.DEV_CRON_URL ?? "http://localhost:3000").replace(/\/+$/, "");
  const minutes = Number(option("--every") ?? 2);
  if (!Number.isFinite(minutes) || minutes < 1) throw new Error("--every: minutos (1 o más)");
  console.log(`Llamando a los crons de ${base} cada ${minutes} min. Ctrl+C para parar.`);
  await tick(base, secret);
  setInterval(() => void tick(base, secret), minutes * 60_000);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
