import type { Metadata } from "next";
import { Suspense } from "react";
import { notFound } from "next/navigation";
import { hasLocale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { routing } from "@/i18n/routing";
import { StepSkeleton } from "@/components/booking/step-skeleton";
import { TeamContent } from "@/components/showcase/team-content";
import { loadSalonConfig } from "@/lib/salon-config";
import { alternatesFor } from "@/lib/seo";

type Props = { params: Promise<{ locale: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  const [t, tMeta, config] = await Promise.all([
    getTranslations({ locale, namespace: "Team" }),
    getTranslations({ locale, namespace: "Metadata" }),
    loadSalonConfig(),
  ]);
  const description = tMeta("team", { salon: config.name });
  return {
    title: t("title"),
    description,
    alternates: alternatesFor(locale, "/team", routing),
    openGraph: { title: `${t("title")} · ${config.name}`, description },
  };
}

export default async function TeamPage({ params }: Props) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);

  const t = await getTranslations("Team");

  return (
    <main className="mx-auto max-w-[75rem] px-5 py-8 md:px-8 md:py-10">
      <h1 className="mb-8 font-display text-4xl leading-[1.05] font-semibold tracking-tight md:text-5xl">
        {t("title")}
      </h1>
      <Suspense fallback={<StepSkeleton />}>
        <TeamContent locale={locale} />
      </Suspense>
    </main>
  );
}
