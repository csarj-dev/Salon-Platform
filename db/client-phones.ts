// Móviles de las clientas en un solo formato («+34641983016») y clientas repetidas juntas.
// Ejecutar con:
//   npx tsx db/client-phones.ts           solo enseña qué cambiaría (no toca nada)
//   npx tsx db/client-phones.ts --apply   lo aplica (todo junto o nada)
// Desde ahora la web, «Nueva cita» y las citas traídas de Koibox ya guardan el formato bueno:
// esto es para los datos de antes. Haz una copia de la base antes de --apply en producción.
import "dotenv/config";
import { pgClient } from "./index";
import { applyClientPhones, loadClientPhones, planClientPhones } from "../lib/client-phones";
import { loadSalonConfig } from "../lib/salon-config";

async function main() {
  const apply = process.argv.includes("--apply");
  const config = await loadSalonConfig();
  const plan = planClientPhones(await loadClientPhones(), config.phoneCountryCode);

  if (plan.normalize.length === 0 && plan.merge.length === 0) {
    console.log("Todos los móviles ya están en el formato bueno y no hay clientas repetidas.");
    return;
  }
  for (const n of plan.normalize) console.log(`#${n.id}  ${n.from}  ->  ${n.to}`);
  for (const m of plan.merge) {
    console.log(
      `${m.phone}: se queda #${m.keep.id} (${m.keep.name}) y se le unen ${m.drop.map((d) => `#${d.id} (${d.name}, ${d.phone})`).join(", ")}`,
    );
  }
  console.log(`\n${plan.normalize.length} a normalizar, ${plan.merge.length} grupos de repetidas.`);
  if (!apply) {
    console.log("No se ha cambiado nada. Para aplicarlo: npx tsx db/client-phones.ts --apply");
    return;
  }
  await applyClientPhones(plan);
  console.log("Hecho.");
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => pgClient.end());
