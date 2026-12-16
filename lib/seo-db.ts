// Qué páginas públicas hay, para app/sitemap.ts: las fijas y las de cada local y servicio.
import { and, eq, isNotNull } from "drizzle-orm";
import { db } from "../db";
import { location, locationService, service } from "../db/schema";
import { getServiceBySlug, hasListedTeam } from "./catalog";
import { LEGAL_PAGES } from "./legal";

// Rutas sin idioma ("/services/laminado"). Solo las que se pueden ver: locales activos con slug,
// servicios con página propia (con contenido y ofrecidos en algún local activo) y el equipo si sale.
export async function listPublicPaths(defaultLocale: string): Promise<string[]> {
  const [locations, services, team] = await Promise.all([
    db
      .select({ slug: location.slug })
      .from(location)
      .where(and(eq(location.active, true), isNotNull(location.slug))),
    db
      .selectDistinct({ slug: service.slug })
      .from(service)
      .innerJoin(locationService, eq(locationService.serviceId, service.id))
      .innerJoin(location, eq(location.id, locationService.locationId))
      .where(and(isNotNull(service.slug), eq(location.active, true))),
    hasListedTeam(),
  ]);
  // getServiceBySlug dice si de verdad tiene página (descripción larga o galería)
  const withPage = await Promise.all(
    services.map(async (s) => ((await getServiceBySlug(s.slug!, defaultLocale, defaultLocale)) ? s.slug! : null)),
  );

  return [
    "",
    "/services",
    "/booking",
    ...(team ? ["/team"] : []),
    ...locations.map((l) => `/locations/${l.slug}`),
    ...withPage.filter((s): s is string => s !== null).map((s) => `/services/${s}`),
    ...LEGAL_PAGES.map((p) => `/legal/${p}`),
  ];
}
