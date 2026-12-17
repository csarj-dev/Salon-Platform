import type { ReactNode } from "react";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { loadSalonConfig } from "@/lib/salon-config";
import { buildWhatsAppLink } from "@/lib/whatsapp-link";
import { SiteHeader } from "@/components/site-header";
import { SiteFooter } from "@/components/site-footer";
import { HeaderBookButton, SiteActionBar, type SiteCta } from "@/components/site-actions";
import { heroCta } from "@/lib/showcase-links";

type Props = {
  children: ReactNode;
  params: Promise<{ locale: string }>;
};

// Cabecera, pie y botón de WhatsApp: solo para la web pública (no para /admin)
export default async function SiteLayout({ children, params }: Props) {
  const { locale } = await params;
  setRequestLocale(locale);

  const [config, tShow] = await Promise.all([
    loadSalonConfig(),
    getTranslations({ locale, namespace: "Showcase" }),
  ]);

  // Enlace de contacto genérico (pie y botón flotante)
  const whatsappHref = config.contact.whatsapp
    ? buildWhatsAppLink(config.contact.whatsapp, tShow("messageGeneric"))
    : null;

  // La acción principal (cabecera y barra del móvil): reservar online o, si no, por WhatsApp
  const main = heroCta({ channels: config.booking.channels, whatsappHref });
  const cta: SiteCta | null =
    main.labelKey === "viewMenu" ? null : { href: main.href, label: tShow(main.labelKey), external: main.type === "whatsapp" };
  const whatsapp =
    config.booking.channels.includes("whatsapp") && whatsappHref
      ? { href: whatsappHref, label: tShow("whatsappChat") }
      : null;

  return (
    <>
      <SiteHeader name={config.name} branding={config.branding} action={cta && <HeaderBookButton cta={cta} />} />
      {children}
      <SiteFooter
        name={config.name}
        branding={config.branding}
        tagline={config.hero?.title?.[locale] ?? config.hero?.title?.[config.defaultLocale]}
        whatsappHref={whatsappHref}
        email={config.contact.email}
        instagram={config.contact.instagram}
      />
      {/* Móvil: barra fija con reservar y WhatsApp; en la reserva, el botón de WhatsApp de siempre */}
      <SiteActionBar cta={cta} whatsapp={whatsapp} />
    </>
  );
}