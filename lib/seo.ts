// SEO de la web pública: direcciones canónicas, versiones por idioma, si se deja indexar y los
// datos estructurados (schema.org) que lee Google. Lo usan los generateMetadata de las páginas,
// app/sitemap.ts y app/robots.ts.
import type { Metadata } from "next";
import { appUrl } from "./app-url";
import type { HoursRow } from "./opening-hours";
import type { SalonConfig } from "./salon-config";

type Env = Record<string, string | undefined>;

// ¿Dejamos que Google la indexe? Solo la web de producción: en Vercel, VERCEL_ENV=production
// (las previews y las ramas, no). Fuera de Vercel, sí, salvo SEO_NOINDEX=true (p. ej. una demo).
export function isIndexable(env: Env = process.env): boolean {
  if (env.SEO_NOINDEX?.trim() === "true") return false;
  if (env.VERCEL_ENV) return env.VERCEL_ENV === "production";
  return true;
}

// Dirección de una página en un idioma: "/es/services/laminado". `path` empieza por "/" o es "".
export function localizedPath(locale: string, path: string): string {
  return `/${locale}${path === "/" ? "" : path}`;
}

// La canónica (esta misma página en este idioma) y sus versiones en los demás idiomas.
// Google las usa para enseñar a cada persona la de su idioma y no tomarlas por copias.
// x-default: la que se enseña si el idioma de quien busca no es ninguno de los nuestros.
// `routing` (i18n/routing.ts) se pasa para que esto se pueda probar sin sus variables de entorno.
export function alternatesFor(
  locale: string,
  path: string,
  routing: { locales: readonly string[]; defaultLocale: string },
): NonNullable<Metadata["alternates"]> {
  const languages: Record<string, string> = {};
  for (const l of routing.locales) languages[l] = localizedPath(l, path);
  languages["x-default"] = localizedPath(routing.defaultLocale, path);
  return { canonical: localizedPath(locale, path), languages };
}

// La descripción del salón en ese idioma (config.seo.description), si la hay
export function salonDescription(config: SalonConfig, locale: string): string | undefined {
  const d = config.seo.description;
  return d?.[locale] ?? d?.[config.defaultLocale];
}

// Recorta un texto largo para la descripción (Google enseña unos 155 caracteres)
export function clip(text: string, max = 155): string {
  const flat = text.replace(/\s+/g, " ").trim();
  if (flat.length <= max) return flat;
  const cut = flat.slice(0, max - 1);
  return `${cut.slice(0, cut.lastIndexOf(" ") > 80 ? cut.lastIndexOf(" ") : cut.length)}…`;
}

// Una ruta de /public o una URL completa -> URL completa (las imágenes de Open Graph la necesitan)
export function absoluteUrl(src: string, env: Env = process.env): string {
  return /^https?:\/\//.test(src) ? src : `${appUrl(env)}${src.startsWith("/") ? "" : "/"}${src}`;
}

// ---- Datos estructurados (JSON-LD, https://schema.org/BeautySalon) ----

const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

type LocationForLd = {
  name: string;
  slug: string | null;
  address: string | null;
  phone: string | null;
  mapsUrl: string | null;
  hours?: HoursRow[];
};

// Un local como BeautySalon: nombre, dirección, teléfono, mapa, horario y redes.
// Con él Google puede enseñar la ficha del negocio con horario y «Cómo llegar».
export function beautySalonLd(
  config: SalonConfig,
  loc: LocationForLd,
  opts: { locale: string; image?: string; env?: Env },
): Record<string, unknown> {
  const env = opts.env ?? process.env;
  const url = `${appUrl(env)}${localizedPath(opts.locale, loc.slug ? `/locations/${loc.slug}` : "")}`;
  const sameAs = [
    config.contact.instagram ? `https://www.instagram.com/${config.contact.instagram}` : null,
    loc.mapsUrl,
  ].filter((v): v is string => Boolean(v));
  return {
    "@context": "https://schema.org",
    "@type": "BeautySalon",
    name: loc.name,
    url,
    ...(opts.image ? { image: absoluteUrl(opts.image, env) } : {}),
    ...(loc.address
      ? { address: { "@type": "PostalAddress", streetAddress: loc.address, addressCountry: countryOf(config) } }
      : {}),
    ...(loc.phone ? { telephone: loc.phone } : {}),
    ...(loc.mapsUrl ? { hasMap: loc.mapsUrl } : {}),
    ...(sameAs.length > 0 ? { sameAs } : {}),
    ...(loc.hours && loc.hours.length > 0
      ? {
          openingHoursSpecification: loc.hours.map((h) => ({
            "@type": "OpeningHoursSpecification",
            dayOfWeek: `https://schema.org/${DAYS[h.weekday - 1]}`,
            opens: h.openTime.slice(0, 5),
            closes: h.closeTime.slice(0, 5),
          })),
        }
      : {}),
    parentOrganization: { "@type": "Organization", name: config.name, url: appUrl(env) },
  };
}

// País de la dirección a partir del prefijo de teléfono del salón (ISO 3166-1)
function countryOf(config: SalonConfig): string | undefined {
  return ({ "34": "ES", "351": "PT", "33": "FR", "39": "IT", "44": "GB" } as Record<string, string>)[
    config.phoneCountryCode
  ];
}
