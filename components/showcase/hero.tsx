import { getImageProps } from "next/image";
import type { CSSProperties, ReactNode } from "react";
import type { HeroConfig } from "@/lib/salon-config";
import { cn } from "@/lib/utils";

type Props = {
  eyebrow?: string; // línea pequeña encima del título («Estudio en Adeje · Tenerife»)
  title: string;
  tagline: string;
  hero?: HeroConfig;
  locale: string;
  defaultLocale: string;
  children: ReactNode; // los botones
};

// Imagen de portada con una versión distinta para móvil (art direction, ver docs de next/image)
function HeroPicture({ hero, src, alt }: { hero: HeroConfig; src: string; alt: string }) {
  const common = { alt, sizes: "100vw", priority: true } as const;

  const desktop = getImageProps({ ...common, src, width: hero.width, height: hero.height });
  const mobile = hero.mobile
    ? getImageProps({
        ...common,
        src: hero.mobile.src,
        width: hero.mobile.width,
        height: hero.mobile.height,
      })
    : null;

  const { srcSet: desktopSrcSet, ...desktopRest } = desktop.props;

  return (
    <picture>
      {mobile && <source media="(max-width: 767px)" srcSet={mobile.props.srcSet} />}
      <img
        {...desktopRest}
        srcSet={desktopSrcSet}
        alt={alt}
        style={{ "--hero-focus": hero.focus } as CSSProperties}
        className="absolute inset-0 -z-10 h-full w-full object-cover object-top md:[object-position:var(--hero-focus,center)]"
      />
    </picture>
  );
}

// Portada (tablero W1): el texto a la izquierda sobre la foto, con un degradado que lo hace legible.
// En el móvil el texto va abajo (degradado de abajo arriba); desde tableta, a la izquierda.
export function Hero({ eyebrow, title, tagline, hero, locale, defaultLocale, children }: Props) {
  const alt = hero ? (hero.alt[locale] ?? hero.alt[defaultLocale] ?? "") : "";
  const hasPhoto = Boolean(hero?.src);

  return (
    <section
      className={cn(
        // isolate: el fondo y el degradado (z negativo) quedan detrás del texto, dentro de esta sección
        "relative isolate flex items-end overflow-hidden md:items-center",
        hero && "min-h-[560px] md:min-h-[640px]",
      )}
    >
      {hero?.src ? (
        <>
          <HeroPicture hero={hero} src={hero.src} alt={alt} />
          <div
            aria-hidden="true"
            className="absolute inset-0 -z-10 bg-linear-to-t from-black/85 via-black/35 to-transparent md:bg-linear-to-r md:from-black/85 md:via-black/55 md:via-40% md:to-transparent md:to-70%"
          />
        </>
      ) : hero ? (
        <div role="img" aria-label={alt} className="absolute inset-0 -z-10 bg-muted" />
      ) : null}

      <div className={cn("mx-auto w-full max-w-[75rem] px-5 py-10 md:px-8 md:py-16", hasPhoto && "text-white")}>
        <div className="max-w-xl">
          {eyebrow && <p className="mb-3 text-xs tracking-[0.12em] uppercase md:text-sm">{eyebrow}</p>}
          <h1 className="font-display text-[2.75rem] leading-[1.02] font-semibold tracking-tight text-balance sm:text-5xl md:text-7xl">
            {title}
          </h1>
          <p className={cn("mt-4 max-w-md text-base md:text-lg", hasPhoto ? "text-white/85" : "text-muted-foreground")}>
            {tagline}
          </p>
          <div className="mt-7 flex flex-wrap gap-3">{children}</div>
        </div>
      </div>
    </section>
  );
}
