import { Mail } from "lucide-react";
import { getTranslations } from "next-intl/server";
import { Link } from "@/i18n/navigation";
import { BrandLogo } from "@/components/brand-logo";
import { LEGAL_PAGES, legalKey } from "@/lib/legal";
import { FaInstagram, FaWhatsapp } from "@/components/brand-icons";
import type { SalonConfig } from "@/lib/salon-config";
import { instagramUrl } from "@/lib/showcase-links";

type Props = {
  name: string;
  branding: SalonConfig["branding"];
  tagline?: string; // la línea bajo el logo (el título de la portada); sin ella, una genérica
  whatsappHref: string | null;
  email?: string;
  instagram?: string;
};

const linkClass = "inline-flex min-h-11 items-center gap-2 underline-offset-4 hover:underline";
const iconClass = "size-4 shrink-0";
const headingClass = "mb-1 font-semibold text-foreground";

// Pie (tablero W1): el salón, el contacto y la información legal, en tres columnas
export async function SiteFooter({ name, branding, tagline, whatsappHref, email, instagram }: Props) {
  const [t, tLegal] = await Promise.all([getTranslations("Footer"), getTranslations("Legal")]);
  const hasContact = whatsappHref || email || instagram;

  return (
    // pb-28 en el móvil: deja sitio a la barra fija de abajo (Reservar cita y WhatsApp)
    <footer className="border-t pb-28 md:pb-0">
      <div className="mx-auto grid max-w-[75rem] gap-8 px-5 py-10 text-sm text-muted-foreground sm:grid-cols-2 md:px-8 lg:grid-cols-3">
        <div className="space-y-2">
          <BrandLogo branding={branding} name={name} className="h-6 w-auto" />
          <p>{tagline ?? t("tagline")}</p>
        </div>

        {hasContact && (
          <div>
            <h2 className={headingClass}>{t("contact")}</h2>
            <ul>
              {whatsappHref && (
                <li>
                  <a href={whatsappHref} target="_blank" rel="noopener noreferrer" className={linkClass}>
                    <FaWhatsapp className={iconClass} aria-hidden="true" />
                    WhatsApp
                  </a>
                </li>
              )}
              {email && (
                <li>
                  <a href={`mailto:${email}`} className={linkClass}>
                    <Mail className={iconClass} aria-hidden="true" />
                    {email}
                  </a>
                </li>
              )}
              {instagram && (
                <li>
                  <a href={instagramUrl(instagram)} target="_blank" rel="noopener noreferrer" className={linkClass}>
                    <FaInstagram className={iconClass} aria-hidden="true" />@{instagram.replace(/^@/, "")}
                  </a>
                </li>
              )}
            </ul>
          </div>
        )}

        {/* Aviso legal, privacidad, cookies y condiciones (obligatorio enlazarlos desde toda la web) */}
        <nav aria-label={t("legal")}>
          <h2 className={headingClass}>{t("legal")}</h2>
          <ul>
            {LEGAL_PAGES.map((p) => (
              <li key={p}>
                <Link href={`/legal/${p}`} className={linkClass}>
                  {tLegal(`nav.${legalKey(p)}`)}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      </div>
    </footer>
  );
}
