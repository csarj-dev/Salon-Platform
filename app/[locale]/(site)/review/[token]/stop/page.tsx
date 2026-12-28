import { Suspense } from "react";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { StepSkeleton } from "@/components/booking/step-skeleton";
import { StopEmails } from "@/components/reviews/stop-emails";

type Props = { params: Promise<{ locale: string; token: string }> };

export const metadata: Metadata = { robots: { index: false, follow: false } };

// «No recibir más estos correos»: el enlace del pie del correo de valoración
export default function StopReviewEmailsPage({ params }: Props) {
  return (
    <main className="mx-auto w-full max-w-lg px-4 py-6 md:py-10">
      <Suspense fallback={<StepSkeleton />}>
        <Content params={params} />
      </Suspense>
    </main>
  );
}

async function Content({ params }: Props) {
  const { locale, token } = await params;
  const t = await getTranslations({ locale, namespace: "Review.stop" });
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-semibold">{t("title")}</h1>
      <p className="text-muted-foreground">{t("text")}</p>
      <StopEmails token={token} />
    </div>
  );
}
