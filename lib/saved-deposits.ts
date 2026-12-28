// La pantalla «Depósitos guardados» del panel: qué depósitos tienen guardados las clientas, cuáles
// ya se usaron y cuáles caducaron. Guardarlos y gastarlos está en lib/deposit-credits.ts.
import { and, asc, count, desc, eq, gt, isNotNull, isNull, lte, or, sql, sum, type SQL } from "drizzle-orm";
import { db } from "../db";
import {
  client, depositCredit, service, serviceCategory, serviceCategoryTranslation, serviceTranslation,
} from "../db/schema";
import { clientSearch } from "./appointment-list";

// available = se puede usar · used = se gastó en otra cita · expired = se pasó el plazo sin usarlo
export const SAVED_STATES = ["available", "used", "expired"] as const;
export type SavedState = (typeof SAVED_STATES)[number];

function stateCondition(state: SavedState, now: Date): SQL | undefined {
  if (state === "used") return isNotNull(depositCredit.usedAt);
  return and(isNull(depositCredit.usedAt), state === "available" ? gt(depositCredit.expiresAt, now) : lte(depositCredit.expiresAt, now));
}

export type SavedDepositRow = {
  id: number;
  clientId: number;
  clientName: string;
  clientPhone: string;
  amountCents: number;
  validFor: string | null; // la categoría (o el servicio sin categoría) para la que vale
  collector: string; // id de payments.collectors
  origin: string; // "cancelled" | "paid_in_full"
  sourceAppointmentId: number;
  createdAt: Date;
  expiresAt: Date;
  usedAt: Date | null;
  usedAppointmentId: number | null; // null con usedAt: esa cita se borró
};

export async function listSavedDeposits(
  state: SavedState,
  opts: { locale: string; now: Date; search?: string; collector?: string; clientId?: number; limit?: number },
): Promise<SavedDepositRow[]> {
  const q = (opts.search ?? "").trim().slice(0, 100);
  const order =
    state === "available"
      ? [asc(depositCredit.expiresAt), asc(depositCredit.id)]
      : [desc(state === "used" ? depositCredit.usedAt : depositCredit.expiresAt), desc(depositCredit.id)];
  const query = db
    .select({
      id: depositCredit.id,
      clientId: depositCredit.clientId,
      clientName: client.name,
      clientPhone: client.phone,
      amountCents: depositCredit.amountCents,
      validFor: sql<string | null>`coalesce(${serviceCategoryTranslation.name}, ${serviceCategory.name}, ${serviceTranslation.name}, ${service.name})`,
      collector: depositCredit.collector,
      origin: depositCredit.origin,
      sourceAppointmentId: depositCredit.sourceAppointmentId,
      createdAt: depositCredit.createdAt,
      expiresAt: depositCredit.expiresAt,
      usedAt: depositCredit.usedAt,
      usedAppointmentId: depositCredit.usedAppointmentId,
    })
    .from(depositCredit)
    .innerJoin(client, eq(client.id, depositCredit.clientId))
    .leftJoin(serviceCategory, eq(serviceCategory.id, depositCredit.categoryId))
    .leftJoin(
      serviceCategoryTranslation,
      and(eq(serviceCategoryTranslation.categoryId, serviceCategory.id), eq(serviceCategoryTranslation.locale, opts.locale)),
    )
    .leftJoin(service, eq(service.id, depositCredit.serviceId))
    .leftJoin(
      serviceTranslation,
      and(eq(serviceTranslation.serviceId, service.id), eq(serviceTranslation.locale, opts.locale)),
    )
    .where(
      and(
        stateCondition(state, opts.now),
        q ? or(...clientSearch(client.name, q)) : undefined,
        opts.collector ? eq(depositCredit.collector, opts.collector) : undefined,
        opts.clientId !== undefined ? eq(depositCredit.clientId, opts.clientId) : undefined,
      ),
    )
    .orderBy(...order);
  return opts.limit === undefined ? query : query.limit(opts.limit);
}

export type SavedDepositSummary = {
  counts: Record<SavedState, number>;
  availableCents: number;
  soon: { count: number; cents: number }; // disponibles que caducan antes de `soonBefore`
  byCollector: { collector: string; cents: number }[]; // quién tiene el dinero de los disponibles
};

export async function savedDepositSummary(now: Date, soonBefore: Date): Promise<SavedDepositSummary> {
  const available = stateCondition("available", now);
  const [[used], [expired], [soon], byCollector] = await Promise.all([
    db.select({ n: count() }).from(depositCredit).where(stateCondition("used", now)),
    db.select({ n: count() }).from(depositCredit).where(stateCondition("expired", now)),
    db
      .select({ n: count(), cents: sum(depositCredit.amountCents).mapWith(Number) })
      .from(depositCredit)
      .where(and(available, lte(depositCredit.expiresAt, soonBefore))),
    db
      .select({ collector: depositCredit.collector, n: count(), cents: sum(depositCredit.amountCents).mapWith(Number) })
      .from(depositCredit)
      .where(available)
      .groupBy(depositCredit.collector)
      .orderBy(asc(depositCredit.collector)),
  ]);
  return {
    counts: { available: byCollector.reduce((t, c) => t + c.n, 0), used: used?.n ?? 0, expired: expired?.n ?? 0 },
    availableCents: byCollector.reduce((t, c) => t + (c.cents ?? 0), 0),
    soon: { count: soon?.n ?? 0, cents: soon?.cents ?? 0 },
    byCollector: byCollector.map((c) => ({ collector: c.collector, cents: c.cents ?? 0 })),
  };
}

export async function countAvailableDeposits(now: Date): Promise<number> {
  const [row] = await db.select({ n: count() }).from(depositCredit).where(stateCondition("available", now));
  return row?.n ?? 0;
}
