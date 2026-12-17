import { Suspense } from "react";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { PageHeader } from "@/components/admin/panel-ui";
import { PanelSkeleton } from "@/components/admin/panel-skeleton";
import { salonCollectors } from "@/lib/collectors";
import { writesToKoibox } from "@/lib/koibox-sync";
import { can, type Permission } from "@/lib/permissions";
import { loadSalonConfig, type SalonConfig } from "@/lib/salon-config";
import { requireStaff } from "@/lib/session";

type Props = { params: Promise<{ locale: string }> };

// Apartados de la ayuda, en orden. Cada uno sale si quien la lee puede usar esa parte del panel
// (y, si depende del salón, si el salón la tiene: Koibox, pagos con tarjeta).
const SECTIONS: { id: HelpId; permission?: Permission; when?: (c: SalonConfig) => boolean }[] = [
  { id: "overview" },
  { id: "agenda", permission: "appointments.view" },
  { id: "new", permission: "appointments.manage" },
  { id: "change", permission: "appointments.manage" },
  { id: "deposits", permission: "deposits.manage" },
  {
    id: "payments",
    permission: "deposits.manage",
    when: (c) => [...salonCollectors(c).byId.values()].some((x) => x.deposit.mode === "card"),
  },
  { id: "koibox", permission: "appointments.view", when: writesToKoibox },
  { id: "settings", permission: "settings.manage" },
  { id: "users", permission: "users.manage" },
  { id: "faq" },
];
type HelpId = "overview" | "agenda" | "new" | "change" | "deposits" | "payments" | "koibox" | "settings" | "users" | "faq";

// Ayuda del panel: cómo se usa cada pantalla. Los textos están en messages (Admin.help) y son
// la misma guía que se entrega en la formación.
export default async function HelpPage({ params }: Props) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: "Admin.help" });

  return (
    <section className="space-y-6">
      <PageHeader title={t("title")} description={t("intro")} />
      <Suspense fallback={<PanelSkeleton />}>
        <HelpContent locale={locale} />
      </Suspense>
    </section>
  );
}

async function HelpContent({ locale }: { locale: string }) {
  const { role } = await requireStaff(locale);
  const [config, t] = await Promise.all([loadSalonConfig(), getTranslations({ locale, namespace: "Admin.help" })]);
  const shown = SECTIONS.filter((s) => (!s.permission || can(role, s.permission)) && (!s.when || s.when(config)));

  return (
    <div className="grid gap-8 lg:grid-cols-[14rem_1fr]">
      <nav aria-label={t("toc")} className="lg:sticky lg:top-4 lg:self-start">
        <p className="mb-2 text-xs font-medium tracking-[0.06em] text-muted-foreground uppercase">{t("toc")}</p>
        <ul className="space-y-0.5 text-sm">
          {shown.map((s) => (
            <li key={s.id}>
              <a href={`#${s.id}`} className="inline-flex min-h-11 items-center underline-offset-4 hover:underline lg:min-h-9">
                {t(`sections.${s.id}.title`)}
              </a>
            </li>
          ))}
        </ul>
      </nav>
      <div className="max-w-3xl space-y-4">
        {shown.map((s) => (
          <article key={s.id} id={s.id} className="scroll-mt-4 space-y-3 rounded-xl border bg-card p-5 leading-relaxed">
            <h2 className="text-lg font-semibold">{t(`sections.${s.id}.title`)}</h2>
            {(t.raw(`sections.${s.id}.paragraphs`) as string[]).map((p) => (
              <p key={p}>{p}</p>
            ))}
          </article>
        ))}
      </div>
    </div>
  );
}
