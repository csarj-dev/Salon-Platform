// /sitemap.xml: la lista de páginas que le damos a Google, cada una con sus versiones por idioma.
// Se genera en cada petición (los locales y servicios salen de la base de datos).
import type { MetadataRoute } from "next";
import { connection } from "next/server";
import { routing } from "@/i18n/routing";
import { appUrl } from "@/lib/app-url";
import { loadSalonConfig } from "@/lib/salon-config";
import { isIndexable, localizedPath } from "@/lib/seo";
import { listPublicPaths } from "@/lib/seo-db";

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  await connection();
  // Una web que no se indexa (preview, demo) no anuncia páginas
  if (!isIndexable()) return [];
  const config = await loadSalonConfig();
  const base = appUrl();
  const paths = await listPublicPaths(config.defaultLocale);

  return paths.flatMap((path) =>
    routing.locales.map((locale) => ({
      url: `${base}${localizedPath(locale, path)}`,
      changeFrequency: path === "" || path === "/booking" ? ("weekly" as const) : ("monthly" as const),
      priority: path === "" ? 1 : path === "/booking" || path === "/services" ? 0.8 : 0.6,
      alternates: {
        languages: Object.fromEntries(routing.locales.map((l) => [l, `${base}${localizedPath(l, path)}`])),
      },
    })),
  );
}
