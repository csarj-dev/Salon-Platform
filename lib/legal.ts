// Páginas legales (/legal/<page>): cuáles hay y los datos del titular que van en los textos.
// Los textos están en messages (namespace Legal) con huecos {owner}, {taxId}…; aquí se rellenan.
import { salonCollectors } from "./collectors";
import type { SalonConfig } from "./salon-config";

export const LEGAL_PAGES = ["notice", "privacy", "cookies", "booking-terms"] as const;
export type LegalPage = (typeof LEGAL_PAGES)[number];

export function isLegalPage(v: string): v is LegalPage {
  return (LEGAL_PAGES as readonly string[]).includes(v);
}

// "booking-terms" -> "bookingTerms" (la clave de sus textos en messages)
export function legalKey(page: LegalPage): "notice" | "privacy" | "cookies" | "bookingTerms" {
  return page === "booking-terms" ? "bookingTerms" : page;
}

export type LegalFacts = {
  owner: string;
  taxId: string;
  address: string;
  email: string;
  site: string;
  salon: string;
  registry: string; // " Inscrita en…" o vacío (va pegado al final de una frase)
};

// Lo que falta sale como `missing` («[pendiente]»), para que se vea en el borrador
export function legalFacts(config: SalonConfig, site: string, missing: string): LegalFacts {
  const l = config.legal;
  return {
    owner: l.owner ?? config.name,
    taxId: l.taxId ?? missing,
    address: l.address ?? missing,
    email: l.email ?? config.contact.email ?? missing,
    site: site.replace(/^https?:\/\//, ""),
    salon: config.name,
    registry: l.registry ? ` ${l.registry.trim().replace(/\.?$/, ".")}` : "",
  };
}

// Rellena {owner}, {taxId}… en un texto de messages leído con t.raw
export function fill(text: string, facts: Record<string, string>): string {
  return text.replace(/\{(\w+)\}/g, (all, key: string) => facts[key] ?? all);
}

// Un párrafo de los textos legales: o texto, o { reviews: texto } si solo aplica con las valoraciones
export type LegalParagraph = string | { reviews: string };
export function paragraphsFor(paragraphs: LegalParagraph[], config: Pick<SalonConfig, "reviews">): string[] {
  return paragraphs.flatMap((p) => (typeof p === "string" ? [p] : config.reviews.enabled ? [p.reviews] : []));
}

// Encargados del tratamiento que aplican a este salón (privacidad): siempre la web, la base de datos
// y el correo; Koibox si se usa; Redsys si algún cobrador cobra con tarjeta.
export function processorsFor(config: SalonConfig): ("hosting" | "email" | "koibox" | "redsys")[] {
  const out: ("hosting" | "email" | "koibox" | "redsys")[] = ["hosting", "email"];
  if (Object.keys(config.koibox.accounts).length > 0) out.push("koibox");
  if ([...salonCollectors(config).byId.values()].some((c) => c.deposit.mode === "card")) out.push("redsys");
  return out;
}

// ¿Algún cobrador cobra el depósito con tarjeta en la web?
export function anyCardDeposit(config: SalonConfig): boolean {
  return [...salonCollectors(config).byId.values()].some((c) => c.deposit.mode === "card");
}
