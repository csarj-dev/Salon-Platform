import { notFound } from "next/navigation";
import { io } from "next/cache";
import { hasLocale } from "next-intl";
import { getTranslations } from "next-intl/server";
import { CopyComment } from "@/components/reviews/copy-comment";
import { ReviewForm } from "@/components/reviews/review-form";
import { Stars } from "@/components/reviews/stars";
import { buttonVariants } from "@/components/ui/button";
import { Link } from "@/i18n/navigation";
import { routing } from "@/i18n/routing";
import { formatDayLong } from "@/lib/format";
import { publicName, REVIEW_LINK_DAYS, starsFromQuery } from "@/lib/review-rules";
import { getReviewPage } from "@/lib/reviews";
import { loadSalonConfig } from "@/lib/salon-config";
import { cn } from "@/lib/utils";
import { buildWhatsAppLink } from "@/lib/whatsapp-link";

type Props = {
  params: Promise<{ locale: string; token: string }>;
  // ?stars=4: la estrella que tocó en el correo; ?edit=1: «Cambiarla o borrarla»
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

const h1 = "text-2xl font-semibold";
const textLink = "inline-flex min-h-11 items-center font-medium underline underline-offset-4";

// Valorar la cita y, después, el agradecimiento (tableros «Valorar» y «Valorar-Gracias»).
export async function ReviewContent({ params, searchParams }: Props) {
  const [{ locale, token }, query] = await Promise.all([params, searchParams]);
  if (!hasLocale(routing.locales, locale)) notFound();
  const [config, t] = await Promise.all([loadSalonConfig(), getTranslations({ locale, namespace: "Review" })]);
  await io();
  const page = await getReviewPage(token, { locale, defaultLocale: config.defaultLocale }, new Date());
  if (!page) notFound();

  const firstName = page.clientName.trim().split(/\s+/)[0];
  const shownName = publicName(page.clientName);
  const day = formatDayLong(page.startsAt, locale, config.timezone);
  const picked = starsFromQuery(query.stars);
  const mine = page.review;

  const whatsapp = config.contact.whatsapp && (
    <a
      href={buildWhatsAppLink(
        config.contact.whatsapp,
        t("whatsappMessage", { name: page.clientName, day, service: page.serviceName }),
      )}
      target="_blank"
      rel="noopener noreferrer"
      className={textLink}
    >
      {t("whatsapp")}
    </a>
  );

  if (page.state === "open" && (!mine || query.edit === "1" || picked !== null)) {
    return (
      <div className="space-y-5">
        <div className="space-y-1">
          <h1 className={h1}>{t("title", { name: firstName })}</h1>
          <p className="text-muted-foreground">{t("what", { service: page.serviceName, staff: page.staffName, day })}</p>
        </div>
        <ReviewForm
          token={token}
          publicName={shownName}
          stars={picked ?? mine?.stars ?? null}
          comment={mine?.comment ?? ""}
          visibility={mine?.visibility ?? "web"}
          existing={mine !== null}
        />
      </div>
    );
  }

  if (!mine) {
    const key = page.state === "closed" ? "closed" : "notYet";
    return (
      <div className="space-y-3">
        <h1 className={h1}>{t(`${key}Title`)}</h1>
        <p className="text-muted-foreground">{key === "closed" ? t("closedText", { days: REVIEW_LINK_DAYS }) : t("notYetText")}</p>
        {whatsapp}
      </div>
    );
  }

  const shown =
    mine.visibility === "private"
      ? t("shown.private")
      : !mine.comment
        ? t("shown.starsOnly")
        : mine.hiddenAt
          ? t("shown.hidden")
          : mine.approvedAt === null
            ? t("shown.waiting")
            : mine.visibility === "web"
              ? t("shown.web", { name: shownName })
              : t("shown.anonymous");
  // Se ofrece a todas, sea cual sea la nota: pedirlo solo a las contentas lo prohíbe Google
  const googleUrl = page.locationSlug ? config.reviews.googleUrls[page.locationSlug] : undefined;

  return (
    <div className="space-y-6">
      <div className="space-y-1.5">
        <h1 className={h1}>{t("thanks", { name: firstName })}</h1>
        <p className="text-muted-foreground">{t("saved")}</p>
      </div>
      <div className="space-y-2 rounded-lg border bg-card p-4">
        <Stars value={mine.stars} label={t("outOf", { n: mine.stars })} />
        {mine.comment && <p className="break-words whitespace-pre-line">{mine.comment}</p>}
        <p className="text-sm text-muted-foreground">{shown}</p>
        {page.state === "open" && (
          <Link href={`/review/${token}?edit=1`} className={textLink}>
            {t("change")}
          </Link>
        )}
      </div>
      {googleUrl && (
        <section className="space-y-3 rounded-lg bg-muted px-4 py-5">
          <h2 className="text-lg font-semibold">{t("googleTitle")}</h2>
          <p>
            {t("googleText")} {mine.comment && t("googlePaste")}
          </p>
          {mine.comment && <CopyComment text={mine.comment} />}
          <a
            href={googleUrl}
            target="_blank"
            rel="noopener noreferrer"
            className={cn(buttonVariants(), "h-12 w-full text-base")}
          >
            {t("google")}
          </a>
        </section>
      )}
      {whatsapp && (
        <section className="space-y-1">
          <h2 className="font-semibold">{t("wrongTitle")}</h2>
          <p className="text-muted-foreground">{t("wrongText")}</p>
          {whatsapp}
        </section>
      )}
      <Link href="/services" className={cn(buttonVariants({ variant: "outline" }), "h-12 w-full bg-card text-base")}>
        {t("bookAgain")}
      </Link>
    </div>
  );
}
