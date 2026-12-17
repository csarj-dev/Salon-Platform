import type { Metadata } from "next";
import { Suspense } from "react";
import { getTranslations } from "next-intl/server";
import { StepSkeleton } from "@/components/booking/step-skeleton";
import { LocationContent } from "@/components/showcase/location-content";
import { getLocationBySlug } from "@/lib/catalog";
import { getPhotoViews } from "@/lib/photos";
import { loadSalonConfig } from "@/lib/salon-config";
import { routing } from "@/i18n/routing";
import { absoluteUrl, alternatesFor } from "@/lib/seo";
import { isValidSlug } from "@/lib/slug";

type Props = { params: Promise<{ locale: string; slug: string }> };

// Título, descripción, imagen para compartir y canónica de cada local. Sin local, nada: la
// página dará 404 sola.
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale, slug } = await params;
  if (!isValidSlug(slug)) return {};
  const location = await getLocationBySlug(slug);
  if (!location) return {};
  const [config, t] = await Promise.all([
    loadSalonConfig(),
    getTranslations({ locale, namespace: "Metadata" }),
  ]);
  const photo =
    location.photoId === null
      ? undefined
      : (
          await getPhotoViews([location.photoId], locale, config.defaultLocale)
        ).get(location.photoId);
  const description = t("location", {
    name: location.address
      ? `${location.name} (${location.address})`
      : location.name,
  });
  return {
    title: location.name,
    description,
    alternates: alternatesFor(locale, `/locations/${slug}`, routing),
    openGraph: {
      title: `${location.name} · ${config.name}`,
      description,
      ...(photo
        ? {
            images: [
              {
                url: absoluteUrl(photo.src),
                width: photo.width,
                height: photo.height,
                alt: photo.alt,
              },
            ],
          }
        : {}),
    },
  };
}

// No es async a propósito: `params` se lee dentro de <Suspense> (ver LocationContent)
export default function LocationPage({ params }: Props) {
  return (
    <main>
      <Suspense
        fallback={
          <div className="mx-auto max-w-[75rem] px-5 py-8 md:px-8 md:py-10">
            <StepSkeleton />
          </div>
        }
      >
        <LocationContent params={params} />
      </Suspense>
    </main>
  );
}
