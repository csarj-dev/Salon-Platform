import type { ReactNode } from "react";
import { getTranslations } from "next-intl/server";
import { Link } from "@/i18n/navigation";
import { PriceList } from "@/components/showcase/price-list";
import { resolveBookingCta } from "@/lib/booking-cta";
import { parseFlowParams } from "@/lib/booking-flow";
import { listLocationsWithHours, listServicesByCategory } from "@/lib/catalog";
import { formatOpeningHours, groupOpeningHours } from "@/lib/opening-hours";
import { buildWhatsAppLink } from "@/lib/whatsapp-link";
import { WhatsAppButton } from "@/components/whatsapp-button";
import { loadSalonConfig } from "@/lib/salon-config";
import { serviceWhatsApp } from "@/lib/showcase-links";
import { cn } from "@/lib/utils";

type Props = {
  locale: string;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function ServicesContent({ locale, searchParams }: Props) {
  const [raw, config, t, tShow] = await Promise.all([
    searchParams,
    loadSalonConfig(),
    getTranslations("Services"),
    getTranslations("Showcase"),
  ]);

  const locations = await listLocationsWithHours();
  if (locations.length === 0) {
    return <p className="text-muted-foreground">{t("empty")}</p>;
  }

  // ?location=ID; si no es válido o no existe, el primero
  const wanted = parseFlowParams(raw).location;
  const location = locations.find((l) => l.id === wanted) ?? locations[0];

  const groups = await listServicesByCategory(location.id, locale, config.defaultLocale);

  const hours = formatOpeningHours(groupOpeningHours(location.hours), locale);
  const whatsappHref = config.contact.whatsapp
    ? buildWhatsAppLink(config.contact.whatsapp, tShow("messageLocation", { location: location.name }))
    : null;
  const anyDeposit = groups.some((g) => g.services.some((s) => s.depositCents));
  const termsLink = (chunks: ReactNode) => (
    <Link href="/legal/booking-terms" className="underline underline-offset-4">
      {chunks}
    </Link>
  );

  return (
    <div className="space-y-6">
      {locations.length > 1 && (
        <nav aria-label={t("locationPicker")}>
          <ul className="flex flex-wrap gap-2">
            {locations.map((l) => {
              const active = l.id === location.id;
              return (
                <li key={l.id}>
                  <Link
                    href={{ pathname: "/services", query: { location: String(l.id) } }}
                    aria-current={active ? "true" : undefined}
                    className={cn(
                      "inline-flex h-11 items-center rounded-full border px-5 text-sm font-medium",
                      active ? "border-primary bg-primary text-primary-foreground" : "bg-card hover:bg-muted",
                    )}
                  >
                    {l.name}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
      )}

      {/* Móvil: la dirección y «Cómo llegar» aquí; en ordenador van en el lateral */}
      {location.address && (
        <p className="text-sm text-muted-foreground lg:hidden">
          {location.address}
          {location.mapsUrl && (
            <>
              {" · "}
              <a href={location.mapsUrl} target="_blank" rel="noopener noreferrer" className="underline underline-offset-4">
                {tShow("directions")}
              </a>
            </>
          )}
        </p>
      )}

      <div className="flex flex-col gap-8 lg:flex-row lg:items-start lg:gap-10">
        <div className="min-w-0 flex-1 space-y-6">
          {groups.length === 0 ? (
            <p className="text-muted-foreground">{t("noServices")}</p>
          ) : (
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
                  whatsapp: serviceWhatsApp(config.contact.whatsapp, {
                    book: tShow("messageBook", { service: s.name, location: location.name }),
                    consult: tShow("messageConsult", { service: s.name, location: location.name }),
                  }),
                })
              }
            />
          )}
          {anyDeposit && <p className="text-sm text-muted-foreground lg:hidden">{t.rich("depositNote", { terms: termsLink })}</p>}
        </div>

        {/* Ordenador: el local elegido, «¿Dudas?» por WhatsApp y la nota del depósito */}
        <aside className="hidden w-80 shrink-0 flex-col gap-4 lg:sticky lg:top-24 lg:flex">
          <div className="space-y-2 rounded-lg border bg-card p-5">
            <p className="text-xs tracking-[0.1em] text-muted-foreground uppercase">{t("yourLocation")}</p>
            <p className="font-display text-2xl leading-tight font-semibold">{location.name}</p>
            {location.address && <p className="text-muted-foreground">{location.address}</p>}
            {hours.length > 0 && (
              <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-0.5 text-sm">
                {hours.map((h) => (
                  <div key={h.days} className="contents">
                    <dt className="text-muted-foreground">{h.days}</dt>
                    <dd>{h.hours ?? tShow("closed")}</dd>
                  </div>
                ))}
              </dl>
            )}
            {location.mapsUrl && (
              <a href={location.mapsUrl} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center text-sm underline underline-offset-4">
                {tShow("directions")}
              </a>
            )}
          </div>
          {whatsappHref && (
            <div className="space-y-2 rounded-lg border bg-muted p-5">
              <p className="font-semibold">{t("helpTitle")}</p>
              <p className="text-sm">{t("helpText")}</p>
              <WhatsAppButton href={whatsappHref} variant="outline" className="mt-1 w-full">
                {tShow("whatsappChat")}
              </WhatsAppButton>
            </div>
          )}
          {anyDeposit && <p className="text-sm text-muted-foreground">{t.rich("depositNote", { terms: termsLink })}</p>}
        </aside>
      </div>
    </div>
  );
}
