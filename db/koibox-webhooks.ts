// Avisos (webhooks) de Koibox: la web se entera en segundos de las citas nuevas o cambiadas allí.
//   npx tsx db/koibox-webhooks.ts list                      los que hay en cada cuenta
//   npx tsx db/koibox-webhooks.ts register                  da de alta «Cita nueva» y «Cita actualizada»
//   npx tsx db/koibox-webhooks.ts remove                    borra los nuestros (los que apuntan a /api/koibox/webhook/)
//   ... --account salon                                     solo esa cuenta
// La dirección sale de APP_URL (tiene que ser https: Koibox no admite otra) y de KOIBOX_WEBHOOK_SECRET.
// Con KOIBOX_DRIVER=api habla con el Koibox real.
import "dotenv/config";
import { appUrl } from "../lib/app-url";
import { getKoiboxClient } from "../lib/koibox/driver";
import { KOIBOX_WEBHOOK_PATH, koiboxWebhookUrl } from "../lib/koibox/webhook-token";
import type { KoiboxWebhookEvent } from "../lib/koibox/types";
import { loadSalonConfig } from "../lib/salon-config";

const EVENTS: KoiboxWebhookEvent[] = ["CITA_CREATED", "CITA_UPDATED"];

// La dirección sin el token (es un secreto): https://…/api/koibox/webhook/salon/1a2b…
const masked = (url: string) => url.replace(/\/([0-9a-f]{4})[0-9a-f]{36}$/, "/$1…");
const ours = (url: string) => url.includes(`${KOIBOX_WEBHOOK_PATH}/`);

function option(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i === -1 ? undefined : process.argv[i + 1];
}

async function main() {
  const command = process.argv[2];
  if (!["list", "register", "remove"].includes(command ?? "")) {
    throw new Error("Uso: npx tsx db/koibox-webhooks.ts <list|register|remove> [--account <cuenta>]");
  }
  const config = await loadSalonConfig();
  const all = Object.keys(config.koibox.accounts);
  const only = option("--account");
  if (only && !all.includes(only)) throw new Error(`Cuenta "${only}" desconocida (hay: ${all.join(", ")})`);

  const secret = process.env.KOIBOX_WEBHOOK_SECRET;
  const base = appUrl();
  if (command === "register") {
    if (!secret) throw new Error("Falta KOIBOX_WEBHOOK_SECRET en .env");
    if (!base.startsWith("https://")) throw new Error(`APP_URL tiene que ser https (Koibox no admite otra): ${base}`);
  }

  for (const account of only ? [only] : all) {
    console.log(`\n━━ ${account} · ${config.koibox.accounts[account].label}`);
    try {
      const api = getKoiboxClient(account, config.koibox);
      const hooks = await api.listWebhooks();

      if (command === "list") {
        if (hooks.length === 0) console.log("  (sin webhooks)");
        for (const h of hooks) {
          const who = h.is_application_managed ? ` · gestionado por «${h.managing_application ?? ""}»` : "";
          console.log(`  ${h.id}  ${h.event}  ${h.is_active ? "activo" : "INACTIVO"}  ${masked(h.url)}${who}`);
        }
      }

      if (command === "register") {
        const url = koiboxWebhookUrl(base, account, secret!);
        for (const event of EVENTS) {
          if (hooks.some((h) => h.url === url && h.event === event)) {
            console.log(`  ${event}: ya estaba`);
            continue;
          }
          const h = await api.createWebhook({
            url,
            event,
            is_active: true,
            is_application_managed: true,
            managing_application: `Web ${config.name}`,
          });
          console.log(`  ${event}: dado de alta (${h.id}) → ${masked(url)}`);
        }
      }

      if (command === "remove") {
        const mine = hooks.filter((h) => ours(h.url));
        if (mine.length === 0) console.log("  (ninguno nuestro)");
        for (const h of mine) {
          await api.deleteWebhook(h.id);
          console.log(`  ${h.id}  ${h.event}: borrado (${masked(h.url)})`);
        }
      }
    } catch (error) {
      console.log(`  No se pudo: ${error instanceof Error ? error.message : String(error)}`);
      process.exitCode = 1;
    }
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
