import { Suspense } from "react";
import { io } from "next/cache";
import { DateTime } from "luxon";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { DepositSections } from "@/components/admin/deposit-sections";
import { Dot, PageHeader, textAction } from "@/components/admin/panel-ui";
import { PanelSkeleton } from "@/components/admin/panel-skeleton";
import { SavedDepositToolbar } from "@/components/admin/saved-deposit-toolbar";
import { Link } from "@/i18n/navigation";
import { hasSeveralCollectors, salonCollectors } from "@/lib/collectors";
import { calendarDayDiff, formatDateLong, formatPrice, formatShortDate } from "@/lib/format";
import { loadSalonConfig, type SalonConfig } from "@/lib/salon-config";
import {
  listSavedDeposits, savedDepositSummary, SAVED_STATES, type SavedDepositRow, type SavedState,
} from "@/lib/saved-deposits";
import { requireStaff } from "@/lib/session";
import { cn } from "@/lib/utils";
import { buildWhatsAppLink, toWhatsAppNumber } from "@/lib/whatsapp-link";

type SearchParams = { tab?: string; q?: string; collector?: string };
type Props = { params: Promise<{ locale: string }>; searchParams: Promise<SearchParams> };

const DAY_MS = 86_400_000;
const SOON_DAYS = 30; // «Caducan pronto»
const MAX_PAST = 200; // usados y caducados: los últimos

const soonLimit = (now: Date) => new Date(now.getTime() + SOON_DAYS * DAY_MS);

// Depósitos guardados (tablero «Depósitos · Guardados»): lo que ya pagaron clientas que anularon a
// tiempo o que pagaron el servicio entero en caja, y si lo han usado.
export default async function SavedDepositsPage({ params, searchParams }: Props) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: "Admin.deposits" });

  return (
    <section className="space-y-5">
      <PageHeader title={t("title")} />
      <Suspense fallback={<div className="h-12" />}>
        <DepositSections locale={locale} active="saved" />
      </Suspense>
      <Suspense fallback={<PanelSkeleton />}>
        <Summary locale={locale} />
      </Suspense>
      {/* La lista, aparte: al buscar o cambiar de pestaña no salta lo de arriba ni se pierde lo escrito */}
      <Suspense fallback={<PanelSkeleton />}>
        <SavedList locale={locale} searchParams={searchParams} />
      </Suspense>
    </section>
  );
}

// Quién cobró, por id. Uno que ya no está en el config se enseña con su id
function collectorView(config: SalonConfig) {
  const { byId } = salonCollectors(config);
  return (id: string) => ({ label: byId.get(id)?.label ?? id, color: byId.get(id)?.color ?? null });
}

const tileClass = "flex flex-col gap-0.5 rounded-xl border bg-card px-3 py-2.5 sm:px-4 sm:py-3.5";

async function Summary({ locale }: { locale: string }) {
  await requireStaff(locale, "deposits.manage");
  const [config, t] = await Promise.all([
    loadSalonConfig(),
    getTranslations({ locale, namespace: "Admin.deposits.saved" }),
  ]);
  await io();
  const now = new Date();
  const s = await savedDepositSummary(now, soonLimit(now));

  const money = (cents: number) => formatPrice(cents, locale, config.currency);
  const amount = (count: number, cents: number) => t("countAmount", { count, amount: money(cents) });
  const collector = collectorView(config);
  const several = hasSeveralCollectors(config);
  const months = config.booking.deposit.saved?.months;

  return (
    <>
      <p className="max-w-3xl text-sm text-muted-foreground">
        {months === undefined ? t("introOff") : t("intro", { months })}
      </p>
      <ul className={cn("grid grid-cols-2 gap-3", several && "lg:grid-cols-4")}>
        <li className={tileClass}>
          <span className="text-sm text-muted-foreground">{t("tiles.available")}</span>
          <span className="text-xl font-semibold sm:text-2xl">{amount(s.counts.available, s.availableCents)}</span>
        </li>
        <li className={cn(tileClass, s.soon.count > 0 && "border-warning text-warning")}>
          <span className={cn("text-sm", s.soon.count === 0 && "text-muted-foreground")}>
            {t("tiles.soon", { days: SOON_DAYS })}
          </span>
          <span className="text-xl font-semibold sm:text-2xl">{amount(s.soon.count, s.soon.cents)}</span>
        </li>
        {several && (
          <li className={cn(tileClass, "col-span-2 gap-2")}>
            <span className="text-sm text-muted-foreground">{t("tiles.holders")}</span>
            {s.byCollector.length === 0 ? (
              <span className="text-sm">{t("tiles.nobody")}</span>
            ) : (
              <ul className="flex flex-col gap-x-6 gap-y-2 text-sm sm:flex-row sm:flex-wrap">
                {s.byCollector.map((c) => (
                  <li key={c.collector} className="flex justify-between gap-3 sm:flex-col sm:gap-0.5">
                    <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                      <Dot color={collector(c.collector).color} />
                      {collector(c.collector).label}
                    </span>
                    <span className="font-semibold">{money(c.cents)}</span>
                  </li>
                ))}
              </ul>
            )}
          </li>
        )}
      </ul>
      <SavedDepositToolbar
        tabs={SAVED_STATES.map((id) => ({ id, label: t(`tabs.${id}`, { count: s.counts[id] }) }))}
        collectors={several ? [...salonCollectors(config).byId.values()].map((c) => ({ id: c.id, label: c.label })) : []}
        labels={{
          tabs: t("tabsLabel"),
          search: t("search"),
          searchPlaceholder: t("searchPlaceholder"),
          collector: t("collector"),
          allCollectors: t("allCollectors"),
          searching: t("searching"),
        }}
      />
    </>
  );
}

const th = "border-b px-4 py-2.5 font-medium";
// En el móvil cada fila es una tarjeta de dos columnas; desde `lg`, una fila de la tabla
const cell = "block lg:table-cell lg:border-b lg:px-4 lg:py-3 lg:align-middle";

async function SavedList({ locale, searchParams }: { locale: string; searchParams: Props["searchParams"] }) {
  await requireStaff(locale, "deposits.manage");
  const sp = await searchParams;
  const state: SavedState = SAVED_STATES.find((s) => s === sp.tab) ?? "available";
  const [config, t, tWa] = await Promise.all([
    loadSalonConfig(),
    getTranslations({ locale, namespace: "Admin.deposits.saved" }),
    getTranslations({ locale, namespace: "Admin.whatsapp" }),
  ]);
  await io();
  const now = new Date();
  const search = typeof sp.q === "string" ? sp.q : undefined;
  const collectorId = typeof sp.collector === "string" ? sp.collector : undefined;
  const rows = await listSavedDeposits(state, {
    locale, now, search, collector: collectorId, limit: state === "available" ? undefined : MAX_PAST,
  });

  if (rows.length === 0) {
    return (
      <p className="rounded-xl border bg-card px-4 py-6 text-sm text-muted-foreground">
        {search?.trim() || collectorId ? t("emptySearch") : t(`empty.${state}`)}
      </p>
    );
  }

  const zone = config.timezone;
  const several = hasSeveralCollectors(config);
  const collector = collectorView(config);
  const money = (cents: number) => formatPrice(cents, locale, config.currency);
  const short = (d: Date) => formatShortDate(d, locale, zone, now);

  // «hoy», «en 11 días», y a partir de dos meses, «en 3 meses»
  const leftText = (d: Date) => {
    const days = calendarDayDiff(now, d, zone);
    if (days < 60) return t("left.days", { days });
    return t("left.months", {
      months: Math.floor(DateTime.fromJSDate(d, { zone }).diff(DateTime.fromJSDate(now, { zone }), "months").months),
    });
  };
  const whatsappHref = (r: SavedDepositRow) =>
    buildWhatsAppLink(
      toWhatsAppNumber(r.clientPhone, config.phoneCountryCode),
      tWa(state === "available" ? "savedDepositReminder" : "savedDepositExpired", {
        name: r.clientName,
        salon: config.name,
        amount: money(r.amountCents),
        what: r.validFor ?? "none",
        date: formatDateLong(r.expiresAt, locale, zone),
      }),
    );
  // La ficha de una cita, entre las de esa clienta
  const appointmentLink = (r: SavedDepositRow, id: number) => (
    <Link
      href={`/admin/appointments/list?client=${r.clientId}&open=${id}#cita-${id}`}
      className="underline underline-offset-4"
    >
      {t("appointment", { id })}
    </Link>
  );

  const soonMs = soonLimit(now).getTime();
  const isSoon = (r: SavedDepositRow) => r.expiresAt.getTime() <= soonMs;
  const groups =
    state === "available"
      ? [
          { key: "soon" as const, rows: rows.filter(isSoon) },
          { key: "later" as const, rows: rows.filter((r) => !isSoon(r)) },
        ].filter((g) => g.rows.length > 0)
      : [{ key: state, rows }];

  return (
    <div className="space-y-5">
      {groups.map((g) => (
        <section key={g.key} className="overflow-hidden rounded-xl border bg-card">
          <div
            className={cn(
              "flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 border-b border-l-4 px-4 py-3",
              g.key === "soon" ? "border-l-warning bg-warning/12" : "bg-background",
            )}
          >
            <h2 className="font-semibold">{t(`groups.${g.key}`, { days: SOON_DAYS })}</h2>
            <span className="text-sm text-muted-foreground">{t(`groups.${g.key}Sub`)}</span>
          </div>
          <table className="block w-full border-separate border-spacing-0 text-sm lg:table lg:table-fixed">
            <caption className="sr-only">{t(`groups.${g.key}`, { days: SOON_DAYS })}</caption>
            <thead className="hidden lg:table-header-group">
              <tr className="text-left text-xs tracking-[0.06em] text-muted-foreground uppercase">
                <th scope="col" className={th}>{t("table.client")}</th>
                <th scope="col" className={th}>{t("table.validFor")}</th>
                <th scope="col" className={cn(th, "w-28 text-right")}>{t("table.amount")}</th>
                {several && <th scope="col" className={th}>{t("table.collector")}</th>}
                <th scope="col" className={th}>{t("table.origin")}</th>
                <th scope="col" className={th}>{t(`table.date.${state}`)}</th>
                <th scope="col" className={cn(th, "w-32")}>
                  <span className="sr-only">{t("table.action")}</span>
                </th>
              </tr>
            </thead>
            <tbody className="block lg:table-row-group">
              {g.rows.map((r) => {
                const c = collector(r.collector);
                return (
                  <tr
                    key={r.id}
                    className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-2 border-b px-4 pt-3.5 pb-2 last:border-b-0 lg:table-row lg:[&:last-child>*]:border-b-0"
                  >
                    <th scope="row" className={cn(cell, "text-left font-normal")}>
                      <Link
                        href={`/admin/appointments/list?client=${r.clientId}`}
                        className="font-medium underline-offset-4 hover:underline"
                      >
                        {r.clientName}
                      </Link>
                      <span className="block text-muted-foreground">{r.clientPhone}</span>
                    </th>
                    <td className={cn(cell, "order-2 col-span-2 lg:order-none")}>
                      <span className="text-muted-foreground lg:hidden">{t("table.validFor")}: </span>
                      {r.validFor ?? t("noCategory")}
                    </td>
                    <td className={cn(cell, "order-1 text-right font-semibold whitespace-nowrap lg:order-none")}>
                      {money(r.amountCents)}
                    </td>
                    {several && (
                      <td className={cn(cell, "order-3 col-span-2 lg:order-none")}>
                        <span className="inline-flex items-center gap-1.5">
                          <Dot color={c.color} />
                          {c.label}
                        </span>
                      </td>
                    )}
                    <td className={cn(cell, "order-4 col-span-2 lg:order-none")}>
                      {t(r.origin === "paid_in_full" ? "origin.paid_in_full" : "origin.cancelled")}
                      <span className="block text-muted-foreground">
                        {appointmentLink(r, r.sourceAppointmentId)} · {t("savedOn", { date: short(r.createdAt) })}
                      </span>
                    </td>
                    <td className={cn(cell, "order-5 self-center lg:order-none")}>
                      <span className="lg:hidden">{t(`table.date.${state}`)} </span>
                      {state === "available" ? (
                        <>
                          <span className={cn("font-semibold", g.key === "soon" && "text-warning")}>{leftText(r.expiresAt)}</span>
                          <span className="block text-muted-foreground">{t("until", { date: short(r.expiresAt) })}</span>
                        </>
                      ) : state === "used" && r.usedAt ? (
                        <>
                          <span className="font-semibold">{t("on", { date: short(r.usedAt) })}</span>
                          <span className="block text-muted-foreground">
                            {r.usedAppointmentId === null ? t("appointmentDeleted") : appointmentLink(r, r.usedAppointmentId)}
                          </span>
                        </>
                      ) : (
                        <span className="font-semibold">{t("on", { date: short(r.expiresAt) })}</span>
                      )}
                    </td>
                    <td className={cn(cell, "order-6 self-center text-right lg:order-none")}>
                      {state !== "used" && (
                        <a
                          href={whatsappHref(r)}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-label={t(state === "available" ? "remindLabel" : "writeLabel", { name: r.clientName })}
                          className={textAction()}
                        >
                          {t(state === "available" ? "remind" : "write")}
                        </a>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>
      ))}
      {state !== "available" && rows.length === MAX_PAST && (
        <p className="text-sm text-muted-foreground">{t("limited", { count: MAX_PAST })}</p>
      )}
    </div>
  );
}
