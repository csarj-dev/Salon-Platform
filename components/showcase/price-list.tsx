import { getTranslations } from "next-intl/server";
import { BookingActions } from "@/components/showcase/booking-actions";
import { ServiceRow } from "@/components/showcase/service-row";
import type { CatalogService, ServiceGroup } from "@/lib/catalog";
import type { BookingCta } from "@/lib/booking-cta";
import { formatPrice } from "@/lib/format";
import { getPhotoViews } from "@/lib/photos";

type Props = {
  groups: ServiceGroup[];
  locale: string;
  defaultLocale: string;
  currency: string;
  // Qué botones lleva cada servicio (ver lib/booking-cta.ts); lista vacía = sin botones
  ctaFor: (service: CatalogService) => BookingCta[];
};

export async function PriceList({ groups, locale, defaultLocale, currency, ctaFor }: Props) {
  const t = await getTranslations("Showcase");

  const photos = await getPhotoViews(
    groups.flatMap((g) => g.services.map((s) => s.photoId)),
    locale,
    defaultLocale,
  );

  // Un solo botón por servicio (tablero W2): el principal. La alternativa por WhatsApp está en la
  // barra de abajo del móvil y en «¿Dudas?» al lado de la carta.
  const renderRows = (services: CatalogService[]) => (
    <ul className="sm:space-y-3">
      {services.map((s) => {
        const main = ctaFor(s)[0];
        return (
          <ServiceRow
            key={s.id}
            name={s.name}
            description={s.description}
            duration={t("minutes", { count: s.durationMin })}
            price={formatPrice(s.priceCents, locale, currency)}
            badge={
              s.requiresConsultation
                ? t("consultationBadge")
                : s.depositCents
                  ? t("depositBadge", { amount: formatPrice(s.depositCents, locale, currency) })
                  : undefined
            }
            action={main ? <BookingActions ctas={[main]} primary /> : undefined}
            photo={s.photoId === null ? undefined : photos.get(s.photoId)}
            detailHref={s.hasDetail && s.slug ? `/services/${s.slug}` : undefined}
            detailLabel={t("viewDetails")}
          />
        );
      })}
    </ul>
  );

  return (
    <div className="space-y-8">
      {groups.map((g) => (
        <section key={g.categoryId ?? "other"} aria-labelledby={`cat-${g.categoryId ?? "other"}`}>
          <h2
            id={`cat-${g.categoryId ?? "other"}`}
            className="mb-1 border-b pb-2 font-display text-2xl font-semibold tracking-tight sm:mb-3 md:text-3xl"
          >
            {g.name ?? t("otherServices")}
          </h2>
          {renderRows(g.services)}
        </section>
      ))}
    </div>
  );
}
