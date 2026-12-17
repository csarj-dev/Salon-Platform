import { getTranslations } from "next-intl/server";
import { Link } from "@/i18n/navigation";
import { Photo } from "@/components/photo";
import { Section } from "@/components/showcase/section";
import { listFeaturedServices } from "@/lib/catalog";
import { formatPrice } from "@/lib/format";
import { getPhotoViews } from "@/lib/photos";

type Props = { locale: string; defaultLocale: string; currency: string };

// «Nuestros servicios» de la portada (tablero W1): tarjetas iguales, cada una con su foto, su
// categoría y su precio («Desde …» si cambia según el local). Toda la tarjeta es el enlace.
export async function FeaturedServices({ locale, defaultLocale, currency }: Props) {
  const [t, tShow, services] = await Promise.all([
    getTranslations("Home"),
    getTranslations("Showcase"),
    listFeaturedServices(locale, defaultLocale),
  ]);

  if (services.length === 0) return null;

  const photos = await getPhotoViews(
    services.map((s) => s.photoId),
    locale,
    defaultLocale,
  );
  const money = (cents: number) => formatPrice(cents, locale, currency);
  const linkClass = "text-sm font-medium underline underline-offset-4";

  return (
    <Section
      title={t("featuredTitle")}
      action={
        <Link href="/services" className={linkClass}>
          {tShow("viewMenu")} →
        </Link>
      }
    >
      <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {services.map((s) => {
          const photo = s.photoId === null ? undefined : photos.get(s.photoId);
          const price = s.requiresConsultation
            ? tShow("consultationBadge")
            : s.priceCents.min === s.priceCents.max
              ? money(s.priceCents.min)
              : t("from", { price: money(s.priceCents.min) });
          return (
            <li key={s.id}>
              <Link
                href={s.hasDetail && s.slug ? `/services/${s.slug}` : "/services"}
                className="group flex h-full flex-col overflow-hidden rounded-lg border bg-card outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
              >
                <Photo
                  photo={photo}
                  ratio="4 / 3"
                  sizes="(min-width: 1024px) 33vw, (min-width: 640px) 50vw, 100vw"
                  className="bg-secondary"
                />
                <div className="flex flex-1 flex-col gap-1.5 p-5">
                  {s.category && (
                    <span className="text-xs tracking-[0.1em] text-muted-foreground uppercase">{s.category}</span>
                  )}
                  <h3 className="font-display text-2xl leading-tight font-semibold group-hover:underline group-hover:underline-offset-4">
                    {s.name}
                  </h3>
                  {s.description && <p className="text-sm text-muted-foreground">{s.description}</p>}
                  <p className="mt-auto pt-2 font-medium">{price}</p>
                </div>
              </Link>
            </li>
          );
        })}
      </ul>
    </Section>
  );
}
