import type { Metadata } from "next";
import { Suspense } from "react";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { Link } from "@/i18n/navigation";
import { buttonVariants } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { WhatsAppButton } from "@/components/whatsapp-button";
import { Section } from "@/components/showcase/section";
import { Hero } from "@/components/showcase/hero";
import { Gallery } from "@/components/showcase/gallery";
import { FeaturedServices } from "@/components/showcase/featured-services";
import { LocationsSection } from "@/components/showcase/locations-section";
import { JsonLd } from "@/components/json-ld";
import { listLocationsWithHours } from "@/lib/catalog";
import { loadSalonConfig } from "@/lib/salon-config";
import { routing } from "@/i18n/routing";
import { alternatesFor, beautySalonLd } from "@/lib/seo";
import { heroCta } from "@/lib/showcase-links";
import { buildWhatsAppLink } from "@/lib/whatsapp-link";
import { cn } from "@/lib/utils";

type Props = { params: Promise<{ locale: string }> };

// Botón claro para cuando la portada tiene foto detrás
const onImage = "bg-background text-foreground hover:bg-background/90";

// La portada usa el título y la descripción del layout; aquí solo su dirección canónica e idiomas
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  return { alternates: alternatesFor(locale, "/", routing) };
}

// Un BeautySalon por local (schema.org): Google puede enseñar dirección, horario y mapa.
// Aparte y en Suspense para que la consulta no retrase la portada.
async function SalonStructuredData({ locale }: { locale: string }) {
  const [config, locations] = await Promise.all([loadSalonConfig(), listLocationsWithHours()]);
  if (locations.length === 0) return null;
  return (
    <JsonLd data={locations.map((l) => beautySalonLd(config, l, { locale, image: config.hero?.src }))} />
  );
}

export default async function HomePage({ params }: Props) {
  const { locale } = await params;
  setRequestLocale(locale);

  const [t, tShow, config] = await Promise.all([
    getTranslations("Home"),
    getTranslations("Showcase"),
    loadSalonConfig(),
  ]);

  const whatsappHref = config.contact.whatsapp
    ? buildWhatsAppLink(config.contact.whatsapp, tShow("messageGeneric"))
    : null;
  const cta = heroCta({ channels: config.booking.channels, whatsappHref });
  const hasPhoto = Boolean(config.hero?.src);

  return (
    <main>
      <Suspense fallback={null}>
        <SalonStructuredData locale={locale} />
      </Suspense>
      {/* 1. Portada: ocupa todo el ancho; un solo botón principal */}
      <Hero
        title={config.branding?.logoText ?? config.name}
        tagline={t("tagline")}
        hero={config.hero}
        locale={locale}
        defaultLocale={config.defaultLocale}
      >
        {cta.type === "whatsapp" ? (
          <WhatsAppButton href={cta.href} className={cn(hasPhoto && onImage)}>
            {tShow(cta.labelKey)}
          </WhatsAppButton>
        ) : (
          <Link
            href={cta.href}
            className={cn(buttonVariants({ size: "lg" }), "h-11 px-6", hasPhoto && onImage)}
          >
            {tShow(cta.labelKey)}
          </Link>
        )}
      </Hero>

      <div className="mx-auto max-w-3xl px-6">
        {/* 2. Servicios destacados (lee la base de datos, por eso va en Suspense) */}
        <Suspense fallback={<Skeleton className="my-10 h-40 w-full" />}>
          <FeaturedServices locale={locale} defaultLocale={config.defaultLocale} />
        </Suspense>

        {/* 3. El estudio */}
        <Section title={t("aboutTitle")}>
          <p className="max-w-prose text-muted-foreground">{t("aboutText")}</p>
        </Section>

        {/* 4. Galería */}
        {config.gallery.length > 0 && (
          <Section title={t("galleryTitle")}>
            <Gallery items={config.gallery} locale={locale} defaultLocale={config.defaultLocale} />
          </Section>
        )}

        {/* 5. Locales */}
        <Suspense fallback={<Skeleton className="my-10 h-56 w-full" />}>
          <LocationsSection
            locale={locale}
            defaultLocale={config.defaultLocale}
            whatsapp={config.contact.whatsapp}
          />
        </Suspense>
      </div>
    </main>
  );
}