"use client";

import { Link, usePathname } from "@/i18n/navigation";
import { buttonVariants } from "@/components/ui/button";
import { FaWhatsapp } from "@/components/brand-icons";
import { WhatsAppFloating } from "@/components/whatsapp-button";
import { cn } from "@/lib/utils";

// La acción principal de la web: reservar online, o por WhatsApp si el salón no reserva online
// (lib/showcase-links.ts, heroCta). En la reserva no se repite: ya estás reservando.
export type SiteCta = { href: string; label: string; external: boolean };

const inBooking = (path: string) => path === "/booking" || path.startsWith("/booking/");

function CtaLink({ cta, className }: { cta: SiteCta; className: string }) {
  return cta.external ? (
    <a href={cta.href} target="_blank" rel="noopener noreferrer" className={className}>
      {cta.label}
    </a>
  ) : (
    <Link href={cta.href} className={className}>
      {cta.label}
    </Link>
  );
}

// «Reservar cita» en la cabecera, desde tableta hacia arriba (en el móvil va en la barra de abajo)
export function HeaderBookButton({ cta }: { cta: SiteCta }) {
  const path = usePathname();
  if (inBooking(path)) return null;
  return <CtaLink cta={cta} className={cn(buttonVariants({ size: "lg" }), "hidden h-11 px-5 md:inline-flex")} />;
}

// Abajo en el móvil: barra fija con «Reservar cita» y WhatsApp (tablero W1m). En ordenador no
// hay nada fijo: la cabecera ya lleva «Reservar cita». En la reserva, que tiene su propia barra
// abajo, se queda el botón redondo de WhatsApp de siempre (encima de esa barra).
export function SiteActionBar({
  cta,
  whatsapp,
}: {
  cta: SiteCta | null;
  whatsapp: { href: string; label: string } | null;
}) {
  const path = usePathname();
  if (inBooking(path)) return whatsapp ? <WhatsAppFloating href={whatsapp.href} label={whatsapp.label} /> : null;
  // Si la acción principal ya es WhatsApp, no hace falta el icono al lado
  const showWhatsapp = whatsapp && !cta?.external;
  if (!cta && !whatsapp) return null;

  return (
    <div className="fixed inset-x-0 bottom-0 z-50 border-t bg-background/95 px-5 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] backdrop-blur md:hidden">
      <div className="mx-auto flex max-w-xl gap-2.5">
        {cta && <CtaLink cta={cta} className={cn(buttonVariants({ size: "lg" }), "h-12 flex-1 text-base")} />}
        {showWhatsapp && (
          <a
            href={whatsapp.href}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={whatsapp.label}
            className={cn(buttonVariants({ variant: "outline", size: "lg" }), "size-12 shrink-0 p-0", !cta && "flex-1")}
          >
            <FaWhatsapp className="size-5" aria-hidden="true" />
            {!cta && <span>{whatsapp.label}</span>}
          </a>
        )}
      </div>
    </div>
  );
}
