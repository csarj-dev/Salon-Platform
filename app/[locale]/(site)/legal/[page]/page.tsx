import type { Metadata } from "next";
import { Suspense } from "react";
import { notFound } from "next/navigation";
import { hasLocale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { routing } from "@/i18n/routing";
import { StepSkeleton } from "@/components/booking/step-skeleton";
import { Link } from "@/i18n/navigation";
import { appUrl } from "@/lib/app-url";
import { formatDateLong } from "@/lib/format";
import {
  LEGAL_PAGES,
  anyCardDeposit,
  fill,
  isLegalPage,
  legalFacts,
  legalKey,
  processorsFor,
} from "@/lib/legal";
import { loadSalonConfig, type SalonConfig } from "@/lib/salon-config";
import { alternatesFor } from "@/lib/seo";
import { cn } from "@/lib/utils";

type Props = { params: Promise<{ locale: string; page: string }> };
type Section = { title: string; paragraphs: string[]; processors?: boolean };

export function generateStaticParams() {
  return routing.locales.flatMap((locale) =>
    LEGAL_PAGES.map((page) => ({ locale, page })),
  );
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale, page } = await params;
  if (!isLegalPage(page)) return {};
  const t = await getTranslations({ locale, namespace: "Legal" });
  const key = legalKey(page);
  return {
    title: t(`${key}.title`),
    description: t(`${key}.description`),
    alternates: alternatesFor(locale, `/legal/${page}`, routing),
  };
}

// Páginas legales (aviso legal, privacidad, cookies y condiciones de la reserva). Los textos son
// genéricos y llevan los datos del titular del config (legal); las condiciones de la reserva se
// escriben con las reglas del config, así que cambian solas si cambian las reglas.
// No es async a propósito: `params` se lee dentro de <Suspense> (como en servicios y locales), para
// que la navegación pinte al momento la cabecera y el pie.
export default function LegalPageView({ params }: Props) {
  return (
    <Suspense
      fallback={
        <main className="mx-auto max-w-[75rem] px-5 py-8 md:px-8 md:py-10">
          <StepSkeleton />
        </main>
      }
    >
      <LegalContent params={params} />
    </Suspense>
  );
}

async function LegalContent({ params }: Props) {
  const { locale, page } = await params;
  if (!hasLocale(routing.locales, locale) || !isLegalPage(page)) notFound();
  setRequestLocale(locale);

  const [t, config] = await Promise.all([
    getTranslations("Legal"),
    loadSalonConfig(),
  ]);
  const key = legalKey(page);
  const facts = legalFacts(config, appUrl(), t("missing"));

  return (
    <main className="mx-auto max-w-[75rem] px-5 py-8 md:px-8 md:py-10">
      {/* La web va a 1200 px; el texto legal, estrecho para que se lea bien */}
      <div className="max-w-3xl">
        <nav
          aria-label={t("nav.title")}
          className="mb-6 flex flex-wrap gap-x-5 gap-y-1 text-sm"
        >
          {LEGAL_PAGES.map((p) => (
            <Link
              key={p}
              href={`/legal/${p}`}
              aria-current={p === page ? "page" : undefined}
              className={cn(
                "inline-flex min-h-11 items-center underline-offset-4 hover:underline",
                p === page ? "font-medium" : "text-muted-foreground",
              )}
            >
              {t(`nav.${legalKey(p)}`)}
            </Link>
          ))}
        </nav>

        {!config.legal.reviewed && (
          <p
            role="note"
            className="mb-6 rounded-lg border border-warning bg-warning/10 px-4 py-3 text-sm text-warning"
          >
            {t("draft")}
          </p>
        )}

        <h1 className="mb-8 font-display text-4xl leading-[1.05] font-semibold tracking-tight md:text-5xl">
          {t(`${key}.title`)}
        </h1>

        <div className="space-y-8 leading-relaxed">
          {page === "booking-terms" ? (
            <BookingTerms config={config} locale={locale} t={t} />
          ) : (
            (t.raw(`${key}.sections`) as Section[]).map((s) => (
              <section key={s.title} className="space-y-3">
                <h2 className="text-lg font-semibold">{s.title}</h2>
                {s.paragraphs.map((p) => (
                  <p key={p}>{fill(p, facts)}</p>
                ))}
                {s.processors && (
                  <ul className="list-disc space-y-1 pl-5">
                    {processorsFor(config).map((id) => (
                      <li key={id}>{t(`privacy.processors.${id}`)}</li>
                    ))}
                  </ul>
                )}
              </section>
            ))
          )}
        </div>

        {config.legal.updatedAt && (
          <p className="mt-10 text-sm text-muted-foreground">
            {t("updated", {
              date: formatDateLong(
                new Date(`${config.legal.updatedAt}T12:00:00Z`),
                locale,
                config.timezone,
              ),
            })}
          </p>
        )}
      </div>
    </main>
  );
}

type T = Awaited<ReturnType<typeof getTranslations<"Legal">>>;

// Las condiciones salen de config.booking (antelación, depósito, anulación, depósito guardado)
function BookingTerms({
  config,
  locale,
  t,
}: {
  config: SalonConfig;
  locale: string;
  t: T;
}) {
  const b = config.booking;
  const hours = b.cancellationNoticeHours;
  const online = b.clientChanges.cancel || b.clientChanges.reschedule;
  const policy =
    b.deposit.policy?.[locale] ?? b.deposit.policy?.[config.defaultLocale];
  const section = (title: string, ...paragraphs: (string | null | false)[]) => (
    <section className="space-y-3">
      <h2 className="text-lg font-semibold">{title}</h2>
      {paragraphs
        .filter((p): p is string => Boolean(p))
        .map((p) => (
          <p key={p}>{p}</p>
        ))}
    </section>
  );

  return (
    <>
      <p>{t("bookingTerms.intro", { salon: config.name })}</p>
      {section(
        t("bookingTerms.bookingTitle"),
        t("bookingTerms.booking", {
          days: b.maxDaysAhead,
          hours: b.minNoticeHours,
        }),
      )}
      {section(
        t("bookingTerms.depositTitle"),
        anyCardDeposit(config)
          ? t("bookingTerms.depositCard", {
              minutes: b.deposit.cardHoldMinutes,
            })
          : t("bookingTerms.depositOther", { hours: b.deposit.holdHours }),
        t("bookingTerms.depositCounts"),
      )}
      {section(
        t("bookingTerms.cancelTitle"),
        online
          ? t("bookingTerms.cancelOnline", { hours })
          : t("bookingTerms.cancelContact", { hours }),
      )}
      {b.deposit.saved
        ? section(
            t("bookingTerms.savedTitle"),
            t("bookingTerms.saved", { hours, months: b.deposit.saved.months }),
            t("bookingTerms.lost"),
          )
        : section(
            t("bookingTerms.savedTitle"),
            t("bookingTerms.lostNoSaved", { hours }),
          )}
      {policy && section(t("bookingTerms.policyTitle"), policy)}
    </>
  );
}
