import { Suspense } from "react";
import { io } from "next/cache";
import { DateTime } from "luxon";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { CheckSalesButton, ReconcileAllButton, ReconcileButton } from "@/components/admin/payment-actions";
import { Dot, PageHeader, SegmentLinks, StatusPill, textAction } from "@/components/admin/panel-ui";
import { PanelSkeleton } from "@/components/admin/panel-skeleton";
import { Link } from "@/i18n/navigation";
import { salonCollectors } from "@/lib/collectors";
import { formatDateTime, formatPrice } from "@/lib/format";
import { writesToKoibox } from "@/lib/koibox-sync";
import { RECONCILE_TONE, needsReconcile, reconcileState } from "@/lib/payment-reconcile";
import { loadSalonConfig } from "@/lib/salon-config";
import { requireStaff } from "@/lib/session";
import { cn } from "@/lib/utils";
import { listLatePayments } from "@/lib/payments-db";
import { listWebPayments } from "@/lib/web-payments";

type SearchParams = { week?: string; collector?: string };
type Props = { params: Promise<{ locale: string }>; searchParams: Promise<SearchParams> };

// Reservas web y cuadre con Koibox (tablero E3): lo cobrado con tarjeta en la web, a qué TPV
// entró y si ya está apuntado como venta «Online» en Koibox.
export default async function PaymentsPage({ params, searchParams }: Props) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: "Admin.payments" });
  const config = await loadSalonConfig();
  const koibox = writesToKoibox(config);

  return (
    <section className="space-y-6">
      <PageHeader
        title={t("title")}
        description={koibox ? t("intro") : t("introLocal")}
        action={koibox ? <CheckSalesButton /> : undefined}
      />
      <Suspense fallback={<PanelSkeleton />}>
        <PaymentsContent locale={locale} searchParams={searchParams} />
      </Suspense>
    </section>
  );
}

const DAY_FORMAT = "yyyy-MM-dd";

async function PaymentsContent({ locale, searchParams }: { locale: string; searchParams: Props["searchParams"] }) {
  await requireStaff(locale, "deposits.manage");
  const [config, t, sp] = await Promise.all([
    loadSalonConfig(),
    getTranslations({ locale, namespace: "Admin.payments" }),
    searchParams,
  ]);
  // La hora actual cambia en cada visita: se excluye del prerenderizado con io() antes de leerla
  await io();
  const now = new Date();
  const zone = config.timezone;
  const money = (cents: number) => formatPrice(cents, locale, config.currency);
  const koibox = writesToKoibox(config);

  // Semana de lunes a domingo (la de la URL, o esta)
  const thisWeek = DateTime.fromJSDate(now, { zone }).startOf("week");
  const asked = sp.week ? DateTime.fromFormat(sp.week, DAY_FORMAT, { zone }) : null;
  const week = asked?.isValid ? asked.startOf("week") : thisWeek;
  const weekEnd = week.plus({ weeks: 1 });

  const { byId } = salonCollectors(config);
  const collectors = [...byId.values()];
  const collector = sp.collector && byId.has(sp.collector) ? sp.collector : undefined;

  const [rows, late] = await Promise.all([
    listWebPayments({ from: week.toJSDate(), to: weekEnd.toJSDate() }, { collector, locale, defaultLocale: config.defaultLocale }),
    // Los que llegaron tarde, de cualquier semana: siempre arriba hasta que se devuelvan
    listLatePayments(),
  ]);
  const withState = rows.map((r) => ({ ...r, state: reconcileState(r, now) }));

  const href = (patch: SearchParams) => {
    const q = new URLSearchParams();
    const w = patch.week ?? week.toFormat(DAY_FORMAT);
    if (w !== thisWeek.toFormat(DAY_FORMAT)) q.set("week", w);
    const c = "collector" in patch ? patch.collector : collector;
    if (c) q.set("collector", c);
    const s = q.toString();
    return `/admin/payments${s ? `?${s}` : ""}`;
  };

  // Totales: lo cobrado (sin lo devuelto), por TPV, y lo que falta por cuadrar
  const paid = withState.filter((r) => r.status === "paid");
  const sum = (list: typeof withState) => list.reduce((s, r) => s + r.amountCents, 0);
  const pendingIds = withState.filter((r) => needsReconcile(r.state)).map((r) => r.paymentId);
  const byCollector = collectors
    .map((c) => ({ c, list: paid.filter((r) => r.collector === c.id) }))
    .filter((x) => x.list.length > 0);
  const refunded = withState.filter((r) => r.status === "refunded");

  const tiles = [
    { key: "total", label: t("tiles.total"), value: money(sum(paid)), sub: t("tiles.count", { count: paid.length }) },
    ...byCollector.map(({ c, list }) => ({
      key: `c-${c.id}`,
      label: t("tiles.collector", { name: c.label }),
      value: money(sum(list)),
      sub: t("tiles.count", { count: list.length }),
      color: c.color,
    })),
    ...(refunded.length > 0
      ? [{ key: "refunded", label: t("tiles.refunded"), value: money(sum(refunded)), sub: t("tiles.count", { count: refunded.length }) }]
      : []),
    {
      key: "pending",
      label: t("tiles.pending"),
      value: String(pendingIds.length),
      sub: koibox ? t("tiles.pendingSub") : t("tiles.pendingSubLocal"),
      danger: pendingIds.length > 0,
    },
  ];

  const weekLabel = t("week", {
    from: week.setLocale(locale).toFormat("d LLL"),
    to: weekEnd.minus({ days: 1 }).setLocale(locale).toFormat("d LLL"),
  });

  return (
    <>
      {late.length > 0 && (
        <div role="alert" className="space-y-2 rounded-xl border border-danger bg-card px-4 py-3.5 text-sm">
          <p className="font-semibold text-danger">{t("late.title", { count: late.length })}</p>
          <p className="text-muted-foreground">{t("late.body")}</p>
          <ul className="space-y-1">
            {late.map((l) => (
              <li key={l.paymentId}>
                <Link
                  href={`/admin/appointments?date=${DateTime.fromJSDate(l.startsAt, { zone }).toFormat(DAY_FORMAT)}&appt=${l.appointmentId}`}
                  className="font-medium underline underline-offset-4"
                >
                  {t("late.item", {
                    client: l.clientName,
                    id: l.appointmentId,
                    date: formatDateTime(l.startsAt, locale, zone),
                    amount: money(l.amountCents),
                  })}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <nav aria-label={t("weekNav")} className="flex items-center gap-1">
          <Link href={href({ week: week.minus({ weeks: 1 }).toFormat(DAY_FORMAT) })} className={cn(textAction(), "px-2")}>
            ← <span className="sr-only">{t("prevWeek")}</span>
          </Link>
          <span className="min-w-40 text-center text-sm font-medium">{weekLabel}</span>
          <Link href={href({ week: week.plus({ weeks: 1 }).toFormat(DAY_FORMAT) })} className={cn(textAction(), "px-2")}>
            → <span className="sr-only">{t("nextWeek")}</span>
          </Link>
          {!week.equals(thisWeek) && (
            <Link href={href({ week: thisWeek.toFormat(DAY_FORMAT) })} className={cn(textAction(), "ml-2")}>
              {t("thisWeek")}
            </Link>
          )}
        </nav>
        {collectors.length > 1 && (
          <SegmentLinks
            label={t("collectorNav")}
            items={[
              { href: href({ collector: undefined }), label: t("allCollectors"), active: !collector },
              ...collectors.map((c) => ({
                href: href({ collector: c.id }),
                label: (
                  <span className="inline-flex items-center gap-1.5">
                    <Dot color={c.color} />
                    {c.label}
                  </span>
                ),
                active: collector === c.id,
              })),
            ]}
          />
        )}
      </div>

      <ul className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {tiles.map((tile) => (
          <li
            key={tile.key}
            className={cn(
              "flex flex-col gap-0.5 rounded-xl border bg-card px-3 py-2.5 sm:px-4 sm:py-3.5",
              "danger" in tile && tile.danger && "border-danger",
            )}
          >
            <span
              className={cn(
                "inline-flex items-center gap-1.5 text-sm text-muted-foreground",
                "danger" in tile && tile.danger && "text-danger",
              )}
            >
              {"color" in tile && <Dot color={tile.color} />}
              {tile.label}
            </span>
            <span className={cn("text-xl font-semibold sm:text-2xl", "danger" in tile && tile.danger && "text-danger")}>
              {tile.value}
            </span>
            <span className="text-sm text-muted-foreground">{tile.sub}</span>
          </li>
        ))}
      </ul>

      {withState.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("empty")}</p>
      ) : (
        <div className="overflow-x-auto rounded-xl border bg-card">
          <table className="w-full min-w-[56rem] text-sm">
            <thead>
              <tr className="border-b text-left text-xs tracking-[0.06em] text-muted-foreground uppercase">
                <th className="px-4 py-3 font-medium">{t("cols.when")}</th>
                <th className="px-4 py-3 font-medium">{t("cols.client")}</th>
                <th className="px-4 py-3 font-medium">{t("cols.service")}</th>
                <th className="px-4 py-3 font-medium">{t("cols.collector")}</th>
                <th className="px-4 py-3 font-medium">{t("cols.payment")}</th>
                <th className="px-4 py-3 text-right font-medium">{t("cols.amount")}</th>
                <th className="px-4 py-3 font-medium">{t("cols.koibox")}</th>
                <th className="px-4 py-3">
                  <span className="sr-only">{t("cols.actions")}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {withState.map((r) => {
                const c = byId.get(r.collector);
                return (
                  <tr key={r.paymentId} className="border-b align-top last:border-b-0">
                    <td className="px-4 py-3.5 whitespace-nowrap">
                      <div>{formatDateTime(r.startsAt, locale, zone)}</div>
                      <div className="text-muted-foreground">{t("reference", { id: r.appointmentId })}</div>
                    </td>
                    <td className="px-4 py-3.5">
                      <Link
                        href={`/admin/appointments/list?client=${r.clientId}`}
                        className="font-medium underline-offset-4 hover:underline"
                      >
                        {r.clientName}
                      </Link>
                      <div className="text-muted-foreground">{r.clientPhone}</div>
                    </td>
                    <td className="px-4 py-3.5">{r.serviceName}</td>
                    <td className="px-4 py-3.5 whitespace-nowrap">
                      <span className="inline-flex items-center gap-1.5">
                        <Dot color={c?.color} />
                        {c?.label ?? r.collector}
                      </span>
                    </td>
                    <td className="px-4 py-3.5">
                      <div>{r.status === "refunded" ? t("type.refunded") : t("type.deposit")}</div>
                      {r.late && (
                        <div className="mt-1">
                          <StatusPill tone="bad">{t("late.pill")}</StatusPill>
                        </div>
                      )}
                      <div className="text-muted-foreground">
                        {t("order", { order: r.orderCode })}
                        {r.test ? ` · ${t("test")}` : ""}
                      </div>
                    </td>
                    <td className="px-4 py-3.5 text-right font-medium whitespace-nowrap">
                      {r.status === "refunded" ? `− ${money(r.amountCents)}` : money(r.amountCents)}
                    </td>
                    <td className="px-4 py-3.5">
                      <StatusPill tone={RECONCILE_TONE[r.state]}>{t(`state.${r.state}`)}</StatusPill>
                      {r.state === "manual" && r.reconciledAt && (
                        <div className="mt-1 text-muted-foreground">
                          {t("markedBy", { name: r.reconciledByName ?? "—", date: formatDateTime(r.reconciledAt, locale, zone) })}
                        </div>
                      )}
                      {koibox && r.checkedAt && r.state !== "manual" && (
                        <div className="mt-1 text-muted-foreground">
                          {t("checkedAt", { date: formatDateTime(r.checkedAt, locale, zone) })}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-1.5 whitespace-nowrap">
                      {(needsReconcile(r.state) || r.state === "manual") && (
                        <ReconcileButton paymentId={r.paymentId} reconciled={r.state === "manual"} />
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-3xl text-sm text-muted-foreground">{koibox ? t("legend") : t("legendLocal")}</p>
        <ReconcileAllButton paymentIds={pendingIds} />
      </div>
    </>
  );
}