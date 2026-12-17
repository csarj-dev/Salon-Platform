import type { Metadata } from "next";
import { Suspense } from "react";
import { notFound } from "next/navigation";
import { hasLocale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { routing } from "@/i18n/routing";
import { StepSkeleton } from "@/components/booking/step-skeleton";
import { ServicesContent } from "@/components/showcase/services-content";
import { loadSalonConfig } from "@/lib/salon-config";
import { alternatesFor } from "@/lib/seo";

type Props = {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata({ params }: Pick<Props, "params">): Promise<Metadata> {
  const { locale } = await params;
  const [t, tMeta, config] = await Promise.all([
    getTranslations({ locale, namespace: "Services" }),
    getTranslations({ locale, namespace: "Metadata" }),
    loadSalonConfig(),
  ]);
  const description = tMeta("services", { salon: config.name });
  return {
    title: t("title"),
    description,
    alternates: alternatesFor(locale, "/services", routing),
    openGraph: { title: `${t("title")} · ${config.name}`, description },
  };
}

export default async function ServicesPage({ params, searchParams }: Props) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);

  const t = await getTranslations("Services");

  return (
    <main className="mx-auto max-w-[75rem] px-5 py-8 md:px-8 md:py-10">
      <h1 className="mb-5 font-display text-4xl font-semibold tracking-tight md:text-5xl">{t("title")}</h1>
      <Suspense fallback={<StepSkeleton />}>
        <ServicesContent locale={locale} searchParams={searchParams} />
      </Suspense>
    </main>
  );
}