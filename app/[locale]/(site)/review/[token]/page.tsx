import { Suspense } from "react";
import type { Metadata } from "next";
import { StepSkeleton } from "@/components/booking/step-skeleton";
import { ReviewContent } from "@/components/reviews/review-content";

type Props = {
  params: Promise<{ locale: string; token: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

// El enlace es privado (lleva el token de la cita): que los buscadores no lo indexen
export const metadata: Metadata = { robots: { index: false, follow: false } };

// No es async a propósito: params y searchParams se leen dentro de <Suspense>
export default function ReviewPage({ params, searchParams }: Props) {
  return (
    <main className="mx-auto w-full max-w-lg px-4 py-6 md:py-10">
      <Suspense fallback={<StepSkeleton />}>
        <ReviewContent params={params} searchParams={searchParams} />
      </Suspense>
    </main>
  );
}
