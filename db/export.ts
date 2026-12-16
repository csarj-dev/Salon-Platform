// Exporta los datos del salón a CSV (para Excel): clientas, citas y depósitos guardados pendientes.
// Es lo que se entrega al salón si deja el servicio. Datos personales: guárdalos con cuidado y no
// los subas al repositorio (la carpeta exports/ está en .gitignore).
// Ejecutar con:
//   npx tsx db/export.ts                    en exports/<fecha>/
//   npx tsx db/export.ts --dir C:\ruta      en esa carpeta
import "dotenv/config";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { DateTime } from "luxon";
import { pgClient } from "./index";
import { buildExport } from "../lib/export-data";
import { loadSalonConfig } from "../lib/salon-config";

async function main() {
  const config = await loadSalonConfig();
  const now = new Date();
  const i = process.argv.indexOf("--dir");
  const dir = resolve(
    i > 0 && process.argv[i + 1]
      ? process.argv[i + 1]
      : join("exports", DateTime.fromJSDate(now, { zone: config.timezone }).toFormat("yyyy-MM-dd_HHmm")),
  );
  mkdirSync(dir, { recursive: true });

  const files = await buildExport({ zone: config.timezone, now, defaultLocale: config.defaultLocale });
  for (const f of files) {
    writeFileSync(join(dir, f.name), f.content, "utf8");
    console.log(`${f.name}: ${f.rows} filas`);
  }
  console.log(`\nGuardado en ${dir}`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => pgClient.end());
