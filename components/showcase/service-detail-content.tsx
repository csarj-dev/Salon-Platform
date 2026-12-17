import { notFound } from "next/navigation";
import { hasLocale } from "next-intl";
import { getTranslations } from "next-intl/server";
import { routing } from "@/i18n/routing";
import { Link } from "@/i18n/navigation";
import { Photo } from "@/components/photo";
import { BookingActions } from "@/components/showcase/booking-actions";
import { Section } from "@/components/showcase/section";
import { resolveBookingCta } from "@/lib/booking-cta";
import { getServiceBySlug } from "@/lib/catalog";
import { formatPrice } from "@/lib/format";
import { getPhotoViews, type PhotoView } from "@/lib/photos";
import { loadSalonConfig } from "@/lib/salon-config";
import { splitParagraphs } from "@/lib/service-detail";
import { serviceWhatsApp } from "@/lib/showcase-links";
import { isValidSlug } from "@/lib/slug";

type Props = { params: Promise<{ locale: string; slug: string }> };

export async function ServiceDetailContent({ params }: Props) {
  const { locale, slug } = await params;
  if (!hasLocale(routing.locales, locale) || !isValidSlug(slug)) notFound();

  const [config, t, tShow] = await Promise.all([
    loadSalonConfig(),
    getTranslations({ locale, namespace: "Service" }),
    getTranslations({ locale, namespace: "Showcase" }),
  ]);

  const detail = await getServiceBySlug(slug, locale, config.defaultLocale);
  if (!detail) notFound();

  const photos = await getPhotoViews(
    [detail.photoId, ...detail.galleryPhotoIds],
    locale,
    config.defaultLocale,
  );
  const cover = detail.photoId === null ? undefined : photos.get(detail.photoId);
  const gallery = detail.galleryPhotoIds
    .map((id) => photos.get(id))
    .filter((p): p is PhotoView => p !== undefined);
  const paragraphs = detail.longDescription ? splitParagraphs(detail.longDescription) : [];

  return (
    <div className="mx-auto max-w-[75rem] space-y-12 px-5 py-8 md:px-8 md:py-10">
      {/* Cabecera (mismo patrón que el local, tablero W3): la foto y, al lado, nombre,
          descripción y dónde se hace, con su precio, duración y la acción de reservar */}
      <div className="space-y-4">
        <Link href="/services" className="inline-flex min-h-11 items-center text-sm text-muted-foreground">
          ← {t("back")}
        </Link>
        <div className="grid gap-8 lg:grid-cols-[3fr_2fr] lg:gap-10">
          <Photo
            photo={cover}
            fallbackAlt={detail.name}
            ratio="4 / 3"
            sizes="(min-width: 1024px) 60vw, 100vw"
            priority
            className="rounded-lg bg-secondary"
          />
          <div className="flex flex-col gap-4">
            <h1 className="font-display text-4xl leading-[1.05] font-semibold tracking-tight md:text-5xl">
              {detail.name}
            </h1>
            {detail.description && <p className="text-lg text-muted-foreground">{detail.description}</p>}
            <h2 className="mt-2 text-sm font-medium tracking-wide text-muted-foreground uppercase">
              {t("offersTitle")}
            </h2>
            <ul className="space-y-3">
              {detail.offers.map((o) => {
                const ctas = resolveBookingCta({
                  channels: config.booking.channels,
                  service: detail,
                  locationId: o.location.id,
                  whatsapp: serviceWhatsApp(config.contact.whatsapp, {
                    book: tShow("messageBook", { service: detail.name, location: o.location.name }),
                    consult: tShow("messageConsult", { service: detail.name, location: o.location.name }),
                  }),
                });
                return (
                  <li key={o.location.id} className="rounded-lg border bg-card px-5 py-4">
                    <div className="flex items-baseline justify-between gap-4">
                      <h3 className="font-medium">
                        {o.location.slug ? (
                          <Link href={`/locations/${o.location.slug}`} className="underline underline-offset-4">
                            {o.location.name}
                          </Link>
                        ) : (
                          o.location.name
                        )}
                      </h3>
                      <span className="shrink-0 text-lg font-medium tabular-nums">
                        {formatPrice(o.priceCents, locale, config.currency)}
                      </span>
                    </div>
                    <p className="mt-1 text-sm text-muted-foreground">
                      {tShow("minutes", { count: o.durationMin })}
                    </p>
                    {ctas.length > 0 && (
                      <div className="mt-3">
                        <BookingActions ctas={ctas} primary />
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        </div>
      </div>

      {paragraphs.length > 0 && (
        <Section title={t("aboutTitle")}>
          <div className="max-w-prose space-y-4 text-lg leading-relaxed">
            {paragraphs.map((p, i) => (
              <p key={i}>{p}</p>
            ))}
          </div>
        </Section>
      )}

      {gallery.length > 0 && (
        <Section title={t("galleryTitle")}>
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
