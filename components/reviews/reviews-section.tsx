import { io } from "next/cache";
import { getTranslations } from "next-intl/server";
import { MoreReviews } from "@/components/reviews/more-reviews";
import { Star, Stars } from "@/components/reviews/stars";
import { Section } from "@/components/showcase/section";
import { publicReviews, type PublicReview } from "@/lib/reviews";
import { loadSalonConfig } from "@/lib/salon-config";

const FIRST = 3; // tarjetas a la vista; el resto, con «Ver más valoraciones»
const GRID = "grid gap-4 sm:grid-cols-2 lg:grid-cols-3";

// «Lo que dicen las clientas» de la portada (tablero «Portada-Valoraciones»). Nada hasta tener
// unas cuantas (reviews.minToShow).
export async function ReviewsSection({ locale }: { locale: string }) {
  const [config, t] = await Promise.all([loadSalonConfig(), getTranslations({ locale, namespace: "HomeReviews" })]);
  if (!config.reviews.enabled) return null;
  await io();
  const data = await publicReviews(config, { locale, defaultLocale: config.defaultLocale });
  if (!data) return null;

  const average = new Intl.NumberFormat(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(data.average);
  const month = new Intl.DateTimeFormat(locale, { month: "long", year: "numeric", timeZone: config.timezone });
  const card = (r: PublicReview) => (
    <li key={r.id} className="flex flex-col gap-3 rounded-lg border bg-card p-6">
      <Stars value={r.stars} label={t("stars", { n: r.stars })} />
      <p className="text-[17px] break-words whitespace-pre-line">{r.comment}</p>
      <p className="mt-auto text-sm text-muted-foreground">
        <span className="block font-medium text-foreground">{r.name ?? t("anonymous", { salon: config.name })}</span>
        <span className="block">
          {r.staffName ? t("serviceWith", { service: r.serviceName, staff: r.staffName }) : r.serviceName}
        </span>
        <span className="block">{month.format(r.startsAt)}</span>
      </p>
      {r.reply && (
        <p className="border-t pt-3 text-sm break-words whitespace-pre-line">
          <span className="font-medium">{t("reply", { salon: config.name })}</span> {r.reply}
        </p>
      )}
    </li>
  );
  const rest = data.reviews.slice(FIRST);

  return (
    <Section
      id="valoraciones"
      title={t("title")}
      action={
        <p className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
          <Star on className="size-6" />
          <span className="text-xl font-semibold">{t("average", { average })}</span>
          <span className="text-muted-foreground">{t("count", { count: data.count })}</span>
        </p>
      }
    >
      <div className="space-y-4">
        {data.reviews.length > 0 && <ul className={GRID}>{data.reviews.slice(0, FIRST).map(card)}</ul>}
        <MoreReviews label={t("more")} rules={t("rules")}>
          {rest.length > 0 && <ul className={GRID}>{rest.map(card)}</ul>}
        </MoreReviews>
      </div>
    </Section>
  );
}
