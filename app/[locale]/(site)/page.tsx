import type { Metadata } from "next";
import Image from "next/image";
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
import { ReviewsSection } from "@/components/reviews/reviews-section";
import { LocationsSection } from "@/components/showcase/locations-section";
import { JsonLd } from "@/components/json-ld";
import { hasListedTeam, listLocationsWithHours } from "@/lib/catalog";
import { loadSalonConfig } from "@/lib/salon-config";
import { routing } from "@/i18n/routing";
import { alternatesFor, beautySalonLd } from "@/lib/seo";
import { heroCta, instagramUrl } from "@/lib/showcase-links";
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

// «Conoce al equipo →», solo si hay equipo publicado (lee la base de datos)
async function TeamLink({ label }: { label: string }) {
  if (!(await hasListedTeam())) return null;
  return (
    <Link href="/team" className="inline-flex min-h-11 items-center font-medium underline underline-offset-4">
      {label} →
    </Link>
  );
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
  const pick = (text?: Record<string, string>) => text?.[locale] ?? text?.[config.defaultLocale];
  const canBook = config.booking.channels.includes("online");
  const ctaButton = (extra?: string) =>
    cta.type === "whatsapp" ? (
      <WhatsAppButton href={cta.href} className={cn("h-12 px-6", extra)}>
        {tShow(cta.labelKey)}
      </WhatsAppButton>
    ) : (
      <Link href={cta.href} className={cn(buttonVariants({ size: "lg" }), "h-12 px-6", extra)}>
        {tShow(cta.labelKey)}
      </Link>
    );
  const about = config.aboutPhotos.slice(0, 2);

  return (
    <main>
      <Suspense fallback={null}>
        <SalonStructuredData locale={locale} />
      </Suspense>
      {/* 1. Portada: el título y la acción principal; la carta, al lado */}
      <Hero
        eyebrow={pick(config.hero?.eyebrow)}
        title={pick(config.hero?.title) ?? config.branding?.logoText ?? config.name}
        tagline={pick(config.hero?.tagline) ?? t("tagline")}
        hero={config.hero}
        locale={locale}
        defaultLocale={config.defaultLocale}
      >
        {ctaButton(hasPhoto ? onImage : undefined)}
        {cta.href !== "/services" && (
          <Link
            href="/services"
            className={cn(
              buttonVariants({ variant: "outline", size: "lg" }),
              "h-12 px-5",
              hasPhoto && "border-white/60 bg-transparent text-white hover:bg-white/10 hover:text-white",
            )}
          >
            {tShow("viewMenu")}
          </Link>
        )}
      </Hero>

      <div className="mx-auto max-w-[75rem] px-5 md:px-8">
        {/* 2. Servicios destacados (lee la base de datos, por eso va en Suspense) */}
        <Suspense fallback={<Skeleton className="my-10 h-72 w-full" />}>
          <FeaturedServices locale={locale} defaultLocale={config.defaultLocale} currency={config.currency} />
        </Suspense>

        {/* 3. El estudio: el texto y, si hay, dos fotos */}
        <section className="grid items-center gap-8 py-10 md:py-14 lg:grid-cols-2 lg:gap-12">
          <div className="space-y-4">
            <h2 className="font-display text-3xl font-semibold tracking-tight md:text-4xl">{t("aboutTitle")}</h2>
            <p className="max-w-prose text-lg text-muted-foreground">{t("aboutText")}</p>
            <Suspense fallback={null}>
              <TeamLink label={t("meetTeam")} />
            </Suspense>
          </div>
          {about.length > 0 && (
            <div className="grid grid-cols-2 gap-3">
              {about.map((p, i) => (
                <div key={p.src ?? i} className={cn("relative overflow-hidden rounded-lg bg-muted", i === 1 && "lg:mt-10")} style={{ aspectRatio: "3 / 4" }}>
                  {p.src && (
                    <Image
                      src={p.src}
                      alt={p.alt[locale] ?? p.alt[config.defaultLocale] ?? ""}
                      fill
                      sizes="(min-width: 1024px) 25vw, 50vw"
                      className="object-cover"
                    />
                  )}
                </div>
              ))}
            </div>
          )}
        </section>

        {/* 4. Galería, con el enlace a Instagram si lo hay */}
        {config.gallery.length > 0 && (
          <Section
            title={t("galleryTitle")}
            action={
              config.contact.instagram && (
                <a
                  href={instagramUrl(config.contact.instagram)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-sm font-medium underline underline-offset-4"
                >
                  {t("instagram", { handle: config.contact.instagram.replace(/^@/, "") })} →
                </a>
              )
            }
          >
            <Gallery items={config.gallery} locale={locale} defaultLocale={config.defaultLocale} />
          </Section>
        )}

        {/* 5. Lo que dicen las clientas; hasta tener unas cuantas, nada */}
        <Suspense fallback={null}>
          <ReviewsSection locale={locale} />
        </Suspense>
      </div>

      {/* 6. Locales, sobre un fondo algo más oscuro */}
      <div className="border-y bg-muted">
        <div className="mx-auto max-w-[75rem] px-5 md:px-8">
          <Suspense fallback={<Skeleton className="my-10 h-56 w-full" />}>
            <LocationsSection locale={locale} defaultLocale={config.defaultLocale} canBook={canBook} />
          </Suspense>
        </div>
      </div>

      {/* 7. La acción principal, otra vez, al final */}
      <section className="mx-auto flex max-w-[75rem] flex-col items-center gap-4 px-5 py-16 text-center md:px-8 md:py-20">
        <h2 className="font-display text-3xl font-semibold tracking-tight text-balance md:text-5xl">{t("ctaTitle")}</h2>
        <p className="max-w-lg text-muted-foreground md:text-lg">{t("ctaText")}</p>
        <div className="flex flex-wrap justify-center gap-3">
          {ctaButton()}
          {whatsappHref && cta.type !== "whatsapp" && (
            <WhatsAppButton href={whatsappHref} variant="outline" className="h-12 px-5">
              {tShow("whatsappChat")}
            </WhatsAppButton>
          )}
        </div>
      </section>
    </main>
  );
}