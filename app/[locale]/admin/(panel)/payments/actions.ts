"use server";

import { revalidatePath } from "next/cache";
import { getLocale } from "next-intl/server";
import { z } from "zod";
import { checkKoiboxSales } from "@/lib/koibox-sales";
import { loadSalonConfig } from "@/lib/salon-config";
import { requireStaff } from "@/lib/session";
import { setPaymentsReconciled } from "@/lib/web-payments";

const idsSchema = z.array(z.number().int().positive()).min(1).max(500);

export type CheckSalesResult =
  | { ok: true; checked: number; settled: number; failed: number }
  | { ok: false; error: "disabled" | "server" };

// «Comprobar ahora»: lee ya las ventas de Koibox, sin esperar al cron
export async function checkSalesNowAction(): Promise<CheckSalesResult> {
  const locale = await getLocale();
  await requireStaff(locale, "deposits.manage");
  try {
    const r = await checkKoiboxSales(await loadSalonConfig());
    if (r.disabled) return { ok: false, error: "disabled" };
    for (const f of r.failed) console.error(`[payments] ventas de ${f.account}: ${f.message}`);
    revalidatePath(`/${locale}/admin/payments`);
    return { ok: true, checked: r.checked, settled: r.settled, failed: r.failed.length };
  } catch (error) {
    console.error("[payments] comprobar ventas", error);
    return { ok: false, error: "server" };
  }
}

export type ReconcileResult = { ok: true; count: number } | { ok: false; error: "invalid" | "server" };

// «Marcar cuadrada» (una o varias) y «Desmarcar»: lo que recepción ha comprobado a mano en Koibox
export async function setReconciledAction(paymentIds: number[], on: boolean): Promise<ReconcileResult> {
  const locale = await getLocale();
  const { user } = await requireStaff(locale, "deposits.manage");
  const ids = idsSchema.safeParse(paymentIds);
  if (!ids.success || typeof on !== "boolean") return { ok: false, error: "invalid" };
  try {
    const count = await setPaymentsReconciled(ids.data, on, user.id);
    revalidatePath(`/${locale}/admin/payments`);
    return { ok: true, count };
  } catch (error) {
    console.error("[payments] marcar cuadrada", error);
    return { ok: false, error: "server" };
  }
}