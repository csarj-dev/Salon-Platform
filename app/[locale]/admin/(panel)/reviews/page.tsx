import { Suspense } from "react";
import { io } from "next/cache";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { PageHeader, StatusPill, textAction, type Tone } from "@/components/admin/panel-ui";
import { PanelSkeleton } from "@/components/admin/panel-skeleton";
import { ReviewActions } from "@/components/admin/review-actions";
import { ReviewToolbar } from "@/components/admin/review-toolbar";
import { Stars } from "@/components/reviews/stars";
import { Link } from "@/i18n/navigation";
import { formatShortDate } from "@/lib/format";
import { listReviews, REVIEW_TABS, reviewSummary, type PanelReview } from "@/lib/reviews";
import { loadSalonConfig } from "@/lib/salon-config";
import { requireStaff } from "@/lib/session";
import { cn } from "@/lib/utils";
import { buildWhatsAppLink, toWhatsAppNumber } from "@/lib/whatsapp-link";

type SearchParams = { tab?: string | string[]; staff?: string | string[] };
type Props = { params: Promise<{ locale: string }>; searchParams: Promise<SearchParams> };

const LIMIT = 100;

// Valoraciones (tablero «Valoraciones-Panel»): la media, cómo se reparten y qué dicen, para
// responder u ocultar comentarios.
export default async function ReviewsPage({ params, searchParams }: Props) {
  const { locale } = await params;
  setRequestLocale(locale);
  const [t, config] = await Promise.all([getTranslations({ locale, namespace: "Admin.reviews" }), loadSalonConfig()]);

  return (
    <section className="space-y-5">
      <PageHeader title={t("title")} description={config.reviews.enabled ? t("intro", { publish: config.reviews.publish }) : t("introOff")} />
      <Suspense fallback={<PanelSkeleton />}>
        <Summary locale={locale} />
      </Suspense>
      <Suspense fallback={<PanelSkeleton />}>
        <List locale={locale} searchParams={searchParams} />
      </Suspense>
    </section>
  );
}

const tile = "rounded-xl border bg-card px-4 py-3.5";

async function Summary({ locale }: { locale: string }) {
  await requireStaff(locale, "reviews.manage");
  const [s, config, t] = await Promise.all([
    reviewSummary(),
    loadSalonConfig(),
    getTranslations({ locale, namespace: "Admin.reviews" }),
  ]);
  const one = (n: number) => new Intl.NumberFormat(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(n);
  const total = s.counts.all;
  const web =
    config.reviews.enabled &&
    (s.webCount >= config.reviews.minToShow
      ? t("inWeb", { average: one(s.webAverage) })
      : t("notInWeb", { min: config.reviews.minToShow }));

  return (
    <>
      <div className="grid gap-3 md:grid-cols-3">
        <div className={tile}>
          <h2 className="text-sm text-muted-foreground">{t("average")}</h2>
          <p className="mt-1 text-2xl font-semibold">{total > 0 ? t("outOf", { average: one(s.average) }) : t("none")}</p>
          <p className="text-sm text-muted-foreground">{[t("count", { count: total }), web].filter(Boolean).join(" · ")}</p>
        </div>
        <div className={tile}>
          <h2 className="text-sm text-muted-foreground">{t("spread")}</h2>
          <ul className="mt-1 text-sm">
            {s.byStars.map((b) => (
              <li key={b.stars} className="grid grid-cols-[5rem_1fr_2rem] items-center gap-2">
                <span>{t("starsRow", { n: b.stars })}</span>
                <span aria-hidden="true" className="h-1.5 overflow-hidden rounded-full bg-muted">
                  <span className="block h-full bg-star" style={{ width: `${total > 0 ? Math.round((b.count / total) * 100) : 0}%` }} />
                </span>
                <span className="text-right">{b.count}</span>
              </li>
            ))}
          </ul>
        </div>
        <div className={tile}>
          <h2 className="text-sm text-muted-foreground">{t("byStaff")}</h2>
          <ul className="mt-1.5 space-y-1 text-sm">
            {s.byStaff.map((p) => (
              <li key={p.staffId} className="flex justify-between gap-3">
                <span>{p.name}</span>
                <span>
                  <span className="font-semibold">{one(p.average)}</span> <span className="text-muted-foreground">· {p.count}</span>
                </span>
              </li>
            ))}
            {s.byStaff.length === 0 && <li>{t("none")}</li>}
          </ul>
        </div>
      </div>
      <ReviewToolbar
        tabs={REVIEW_TABS.map((id) => ({ id, label: t(`tabs.${id}`, { count: s.counts[id] }) }))}
        staff={s.byStaff.map((p) => ({ id: p.staffId, name: p.name }))}
        labels={{ tabs: t("tabsLabel"), staff: t("staff"), allStaff: t("allStaff") }}
      />
    </>
  );
}

type Place = "web" | "anonymous" | "private" | "hidden" | "waiting";
const PLACE_TONE: Record<Place, Tone> = { web: "ok", anonymous: "ok", private: "wait", hidden: "neutral", waiting: "wait" };

function placeOf(r: PanelReview): Place {
  if (r.visibility === "private") return "private";
  if (r.hiddenAt) return "hidden";
  if (r.waiting) return "waiting";
  return r.visibility === "web" ? "web" : "anonymous";
}

async function List({ locale, searchParams }: { locale: string; searchParams: Props["searchParams"] }) {
  await requireStaff(locale, "reviews.manage");
  const sp = await searchParams;
  const tab = REVIEW_TABS.find((x) => x === sp.tab) ?? "all";
  const staffId = typeof sp.staff === "string" && /^\d{1,9}$/.test(sp.staff) ? Number(sp.staff) : undefined;
  const [rows, config, t] = await Promise.all([
    listReviews(tab, { staffId, limit: LIMIT }),
    loadSalonConfig(),
    getTranslations({ locale, namespace: "Admin.reviews" }),
  ]);
  await io();
  const now = new Date();

  if (rows.length === 0) {
    return (
      <p className="rounded-xl border bg-card px-4 py-6 text-sm text-muted-foreground">
        {t(staffId === undefined ? "empty" : "emptyStaff")}
      </p>
    );
  }

  return (
    <div className="space-y-3">
      <ul className="overflow-hidden rounded-xl border bg-card text-sm">
        {rows.map((r) => {
          const place = placeOf(r);
          const onWeb = place === "web" || place === "anonymous";
          return (
            <li key={r.reviewId} className="grid gap-x-6 gap-y-3 border-b px-4 py-4 last:border-b-0 md:grid-cols-[14rem_1fr]">
              <div>
                <Stars value={r.stars} label={t("stars", { n: r.stars })} className="size-[18px]" />
                <Link
                  href={`/admin/appointments/list?client=${r.clientId}&open=${r.id}#cita-${r.id}`}
                  className="mt-1 block font-medium underline-offset-4 hover:underline"
                >
                  {r.clientName}
                </Link>
                <span className="block text-muted-foreground">{t("serviceWith", { service: r.serviceName, staff: r.staffName })}</span>
                <span className="block text-muted-foreground">{formatShortDate(r.createdAt, locale, config.timezone, now)}</span>
              </div>
              <div className="min-w-0 space-y-2">
                <p className={cn("text-[15px] break-words whitespace-pre-line", !r.comment && "text-muted-foreground")}>
                  {r.comment ?? t("noComment")}
                </p>
                {r.reply && (
                  <p className="rounded-lg bg-background px-3 py-2.5 break-words whitespace-pre-line">
                    <span className="font-medium">{t("yourReply")}</span> {r.reply}
                  </p>
                )}
                {/* La clave cambia con la respuesta: el cuadro de texto vuelve a empezar con lo guardado */}
                <ReviewActions
                  key={r.reply ?? ""}
                  id={r.reviewId}
                  clientFirstName={r.clientName.trim().split(/\s+/)[0]}
                  reply={r.reply}
                  canReply={onWeb && r.comment !== null}
                  canHide={(onWeb || place === "waiting") && r.comment !== null}
                  canShow={place === "hidden" ? "again" : place === "waiting" ? "publish" : null}
                  canMark={r.todo && place !== "waiting"}
                >
                  <StatusPill tone={PLACE_TONE[place]}>
                    {t(`place.${place}`)}
                    {r.hiddenReason && `: ${t(`reasons.${r.hiddenReason as "insults" | "personal_data"}`)}`}
                  </StatusPill>
                  {place === "private" && (
                    <a
                      href={buildWhatsAppLink(
                        toWhatsAppNumber(r.clientPhone, config.phoneCountryCode),
                        t("whatsappMessage", { name: r.clientName.trim().split(/\s+/)[0], salon: config.name, service: r.serviceName }),
                      )}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={t("whatsappLabel", { name: r.clientName })}
                      className={textAction()}
                    >
                      {t("whatsapp")}
                    </a>
                  )}
                </ReviewActions>
              </div>
            </li>
          );
        })}
      </ul>
      {rows.length === LIMIT && <p className="text-sm text-muted-foreground">{t("limited", { count: LIMIT })}</p>}
    </div>
  );
}
