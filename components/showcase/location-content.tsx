import { notFound } from "next/navigation";
import { hasLocale } from "next-intl";
import { getTranslations } from "next-intl/server";
import { routing } from "@/i18n/routing";
import { Link } from "@/i18n/navigation";
import { JsonLd } from "@/components/json-ld";
import { Photo } from "@/components/photo";
import { buttonVariants } from "@/components/ui/button";
import { PriceList } from "@/components/showcase/price-list";
import { Section } from "@/components/showcase/section";
import { resolveBookingCta } from "@/lib/booking-cta";
import {
  getLocationBySlug, listLocationGalleryPhotoIds, listServicesByCategory, listTeam
} from "@/lib/catalog";
import { formatOpeningHours, groupOpeningHours } from "@/lib/opening-hours";
import { getPhotoViews, type PhotoView } from "@/lib/photos";
import { loadSalonConfig } from "@/lib/salon-config";
import { beautySalonLd } from "@/lib/seo";
import { serviceWhatsApp } from "@/lib/showcase-links";
import { isValidSlug } from "@/lib/slug";
import { buildWhatsAppLink } from "@/lib/whatsapp-link";
import { TeamCard } from "@/components/showcase/team-card";
import { initialsOf } from "@/lib/initials";
import { cn } from "@/lib/utils";

type Props = { params: Promise<{ locale: string; slug: string }> };

export async function LocationContent({ params }: Props) {
  const { locale, slug } = await params;
  if (!hasLocale(routing.locales, locale) || !isValidSlug(slug)) notFound();

  const [config, t, tShow] = await Promise.all([
    loadSalonConfig(),
    getTranslations({ locale, namespace: "Location" }),
    getTranslations({ locale, namespace: "Showcase" }),
  ]);

  const location = await getLocationBySlug(slug);
  if (!location) notFound();

    const [galleryIds, groups, team] = await Promise.all([
    listLocationGalleryPhotoIds(location.id),
    listServicesByCategory(location.id, locale, config.defaultLocale),
    listTeam(locale, config.defaultLocale, { locationId: location.id }),
  ]);
  const photos = await getPhotoViews(
    [location.photoId, ...galleryIds, ...team.map((m) => m.photoId)],
    locale,
    config.defaultLocale,
  );
  const cover = location.photoId === null ? undefined : photos.get(location.photoId);
  const gallery = galleryIds
    .map((id) => photos.get(id))
    .filter((p): p is PhotoView => p !== undefined);

  const whatsapp = config.contact.whatsapp;

  const hours = formatOpeningHours(groupOpeningHours(location.hours), locale);
  const whatsappHref = whatsapp
    ? buildWhatsAppLink(whatsapp, tShow("messageLocation", { location: location.name }))
    : null;
  const canBook = config.booking.channels.includes("online");

  return (
    <div className="mx-auto max-w-[75rem] space-y-12 px-5 py-8 md:px-8 md:py-10">
      <JsonLd data={beautySalonLd(config, location, { locale, image: cover?.src ?? config.hero?.src })} />
      {/* Cabecera del local (tablero W3): la foto y, al lado, nombre, dirección, horario y acciones */}
      <div className="space-y-4">
        <Link href="/#locales" className="inline-flex min-h-11 items-center text-sm text-muted-foreground">
          ← {t("back")}
        </Link>
        <div className="grid gap-8 lg:grid-cols-[3fr_2fr] lg:gap-10">
          <Photo
            photo={cover}
            fallbackAlt={location.name}
            ratio="4 / 3"
            sizes="(min-width: 1024px) 60vw, 100vw"
            priority
            className="rounded-lg bg-secondary"
          />
          <div className="flex flex-col gap-4">
            <h1 className="font-display text-4xl leading-[1.05] font-semibold tracking-tight md:text-5xl">{location.name}</h1>
            {location.address && <p className="text-lg text-muted-foreground">{location.address}</p>}
            {hours.length > 0 && (
              <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1 rounded-lg border bg-card px-5 py-4">
                {hours.map((h) => (
                  <div key={h.days} className="contents">
                    <dt className="text-muted-foreground">{h.days}</dt>
                    <dd>{h.hours ?? tShow("closed")}</dd>
                  </div>
                ))}
              </dl>
            )}
            {location.phone && (
              <a href={`tel:${location.phone.replace(/[^\d+]/g, "")}`} className="underline underline-offset-4">
                {tShow("call")} {location.phone}
              </a>
            )}
            <div className="flex flex-wrap items-center gap-2.5 lg:mt-auto">
              {canBook && (
                <Link
                  href={`/booking?location=${location.id}`}
                  className={cn(buttonVariants({ size: "lg" }), "h-12 px-6")}
                >
                  {t("bookHere")}
                </Link>
              )}
              {location.mapsUrl && (
                <a
                  href={location.mapsUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={cn(buttonVariants({ variant: "outline", size: "lg" }), "h-12 px-5")}
                >
                  {tShow("directions")}
                </a>
              )}
              {whatsappHref && (
                <a
                  href={whatsappHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex h-12 items-center px-1 font-medium underline underline-offset-4"
                >
                  WhatsApp
                </a>
              )}
            </div>
          </div>
        </div>
      </div>

      {groups.length > 0 && (
        <Section
          title={t("servicesTitle")}
          className="scroll-mt-20"
          action={
            <Link href={{ pathname: "/services", query: { location: String(location.id) } }} className="text-sm font-medium underline underline-offset-4">
              {tShow("viewMenu")} →
            </Link>
          }
        >
          <PriceList
            groups={groups}
            locale={locale}
            defaultLocale={config.defaultLocale}
            currency={config.currency}
            ctaFor={(s) =>
              resolveBookingCta({
                channels: config.booking.channels,
                service: s,
                locationId: location.id,
                whatsapp: serviceWhatsApp(whatsapp, {
                  book: tShow("messageBook", { service: s.name, location: location.name }),
                  consult: tShow("messageConsult", { service: s.name, location: location.name }),
                }),
              })
            }
          />
        </Section>
      )}

      {team.length > 0 && (
        <Section title={t("teamTitle")} className="scroll-mt-20">
          <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {team.map((m) => (
              <li key={m.id}>
                <TeamCard
                  name={m.name}
                  role={m.role}
                  bio={m.bio}
                  photo={m.photoId === null ? undefined : photos.get(m.photoId)}
                  initials={initialsOf(m.name)}
                />
              </li>
            ))}
          </ul>
        </Section>
      )}

      {gallery.length > 0 && (
        <Section title={t("galleryTitle")} className="scroll-mt-20">
          <ul className="grid grid-cols-2 gap-2 md:grid-cols-3 md:gap-3">
            {gallery.map((p) => (
              <li key={p.id} className="overflow-hidden rounded-lg">
                <Photo photo={p} ratio="4 / 3" sizes="(min-width: 768px) 33vw, 50vw" />
              </li>
            ))}
          </ul>
        </Section>
      )}
    </div>
  );
}
