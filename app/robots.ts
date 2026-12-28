// /robots.txt: qué pueden recorrer los buscadores. El panel, la API y las páginas privadas de cada
// reserva (enlace secreto de la clienta) quedan fuera. Fuera de producción, nada (lib/seo.ts).
import type { MetadataRoute } from "next";
import { connection } from "next/server";
import { appUrl } from "@/lib/app-url";
import { isIndexable } from "@/lib/seo";

export default async function robots(): Promise<MetadataRoute.Robots> {
  await connection();
  if (!isIndexable()) return { rules: { userAgent: "*", disallow: "/" } };
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      disallow: ["/api/", "/*/admin", "/*/booking/confirmed/", "/*/review/"],
    },
    sitemap: `${appUrl()}/sitemap.xml`,
  };
}
