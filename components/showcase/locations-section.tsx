import { getTranslations } from "next-intl/server";
import { Link } from "@/i18n/navigation";
import { buttonVariants } from "@/components/ui/button";
import { Photo } from "@/components/photo";
import { Section } from "@/components/showcase/section";
import { listLocationsWithHours } from "@/lib/catalog";
import { formatOpeningHours, groupOpeningHours } from "@/lib/opening-hours";
import { getPhotoViews } from "@/lib/photos";
import { cn } from "@/lib/utils";

type Props = { locale: string; defaultLocale: string; canBook: boolean };

// «Dónde encontrarnos» de la portada (tablero W1): una tarjeta por local, foto a la izquierda en
// ordenador, con «Reservar aquí» (la reserva ya con ese local elegido), «Cómo llegar» y «Ver local».
// WhatsApp no va aquí: está en la barra de abajo del móvil y al final de la portada.
export async function LocationsSection({ locale, defaultLocale, canBook }: Props) {
  const [t, tShow, locations] = await Promise.all([
    getTranslations("Home"),
    getTranslations("Showcase"),
    listLocationsWithHours(),
  ]);

  if (locations.length === 0) return null;

  const photos = await getPhotoViews(
    locations.map((l) => l.photoId),
    locale,
    defaultLocale,
  );
  const outline = cn(buttonVariants({ variant: "outline", size: "lg" }), "h-11 px-4");

  return (
    <Section id="locales" title={t("locationsTitle")}>
      <ul className="grid gap-4 lg:grid-cols-2">
        {locations.map((l) => {
          const hours = formatOpeningHours(groupOpeningHours(l.hours), locale);
          return (
            <li key={l.id}>
              <article className="grid h-full overflow-hidden rounded-lg border bg-card sm:grid-cols-[12.5rem_1fr]">
                <Photo
                  photo={l.photoId === null ? undefined : photos.get(l.photoId)}
                  ratio="16 / 9"
                  sizes="(min-width: 640px) 200px, 100vw"
                  className="bg-secondary sm:aspect-auto! sm:h-full"
                />
                <div className="flex flex-col gap-2.5 p-5">
                  <h3 className="font-display text-2xl leading-tight font-semibold">{l.name}</h3>
                  {l.address && <p className="text-muted-foreground">{l.address}</p>}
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
                  <div className="mt-auto flex flex-wrap items-center gap-2 pt-2">
                    {canBook && (
                      <Link href={`/booking?location=${l.id}`} className={cn(buttonVariants({ size: "lg" }), "h-11 px-4")}>
                        {tShow("bookHere")}
                      </Link>
                    )}
                    {l.mapsUrl && (
                      <a href={l.mapsUrl} target="_blank" rel="noopener noreferrer" className={outline}>
                        {tShow("directions")}
                      </a>
                    )}
                    {l.slug && (
                      <Link href={`/locations/${l.slug}`} className="inline-flex h-11 items-center px-1 text-sm font-medium underline underline-offset-4">
                        {tShow("viewLocation")}
                      </Link>
                    )}
                  </div>
                </div>
              </article>
            </li>
          );
        })}
      </ul>
    </Section>
  );
}
