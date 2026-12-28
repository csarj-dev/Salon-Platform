import { io } from "next/cache";
import { getTranslations } from "next-intl/server";
import { countPendingDeposits } from "@/lib/deposit-db";
import { loadSalonConfig } from "@/lib/salon-config";
import { countAvailableDeposits } from "@/lib/saved-deposits";
import { requireStaff } from "@/lib/session";
import { SegmentLinks } from "./panel-ui";

// Los dos apartados de Depósitos: «Esperando pago» y «Guardados». Si el salón no guarda depósitos,
// solo hay uno y no se pinta nada.
export async function DepositSections({ locale, active }: { locale: string; active: "pending" | "saved" }) {
  await requireStaff(locale, "deposits.manage");
  const config = await loadSalonConfig();
  if (!config.booking.deposit.saved) return null;
  await io();
  const now = new Date();
  const [t, pending, saved] = await Promise.all([
    getTranslations({ locale, namespace: "Admin.deposits.sections" }),
    countPendingDeposits(now),
    countAvailableDeposits(now),
  ]);
  return (
    <SegmentLinks
      label={t("label")}
      items={[
        { href: "/admin/deposits", label: t("pending", { count: pending }), active: active === "pending" },
        { href: "/admin/deposits/saved", label: t("saved", { count: saved }), active: active === "saved" },
      ]}
    />
  );
}
