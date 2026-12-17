import type { Metadata } from "next";
import { Suspense } from "react";
import { StepSkeleton } from "@/components/booking/step-skeleton";
import { ServiceDetailContent } from "@/components/showcase/service-detail-content";
import { getServiceBySlug } from "@/lib/catalog";
import { getPhotoViews } from "@/lib/photos";
import { loadSalonConfig } from "@/lib/salon-config";
import { routing } from "@/i18n/routing";
import { absoluteUrl, alternatesFor, clip } from "@/lib/seo";
import { isValidSlug } from "@/lib/slug";

type Props = { params: Promise<{ locale: string; slug: string }> };

// Título, descripción (la corta del servicio, o el principio de la larga), foto para compartir y
// canónica. Sin página de servicio, nada: la página dará 404 sola.
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale, slug } = await params;
  if (!isValidSlug(slug)) return {};
  const config = await loadSalonConfig();
  const detail = await getServiceBySlug(slug, locale, config.defaultLocale);
  if (!detail) return {};
  const text = detail.description ?? detail.longDescription;
  const description = text ? clip(text) : undefined;
  const photo =
    detail.photoId === null
      ? undefined
      : (
          await getPhotoViews([detail.photoId], locale, config.defaultLocale)
        ).get(detail.photoId);
  return {
    title: detail.name,
    ...(description ? { description } : {}),
    alternates: alternatesFor(locale, `/services/${slug}`, routing),
    openGraph: {
      title: `${detail.name} · ${config.name}`,
      ...(description ? { description } : {}),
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

// No es async a propósito: `params` se lee dentro de <Suspense> (ver ServiceDetailContent)
export default function ServiceDetailPage({ params }: Props) {
  return (
    <main>
      <Suspense
        fallback={
          <div className="mx-auto max-w-[75rem] px-5 py-8 md:px-8 md:py-10">
            <StepSkeleton />
          </div>
        }
      >
        <ServiceDetailContent params={params} />
      </Suspense>
    </main>
  );
}
