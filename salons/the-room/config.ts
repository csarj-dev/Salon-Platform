const config = {
  name: "The Room",
  timezone: "Atlantic/Canary",
  locales: ["es", "en"],
  defaultLocale: "es",
  branding: {
    logoText: "The Room",
    logo: "/salons/the-room/the-room-wordmark-dark.svg",
    logoWidth: 987,
    logoHeight: 155,
  },
  initialLocations: [
    { name: "The Room Studio", address: "Luján Pérez, 27, Adeje" },
    { name: "The Room Micropigmentacion", address: "Plaza César Manrique, 10, Local 3, Adeje" },
  ],
  booking: {
    slotStepMin: 30,
    bufferMin: 0,
    minNoticeHours: 2,
    maxDaysAhead: 60,
    cancellationNoticeHours: 24,
    channels: ["online", "whatsapp"],
    // De dónde salen los huecos: "local" hasta tener las claves de Koibox; luego "koibox".
    // Para probar en local sin tocar esto: BOOKING_AVAILABILITY=koibox en el .env
    availability: "local",
    // Depósitos: el importe se pone en cada servicio (npx tsx db/service-deposit.ts).
    // Cómo se pagan va en payments (abajo). Sin `policy`: las condiciones de la
    // reserva ya explican las reglas; solo hace falta si el salón quiere añadir algo suyo (es y en).
    deposit: {
      holdHours: 24,
      // Con tarjeta en la web: minutos que se guarda la hora mientras la clienta paga
      cardHoldMinutes: 15,
      // Depósito guardado si anula con 24 h o más (provisional hasta que lo confirmen las dueñas)
      saved: { months: 6 },
    },
  },
  // Quién cobra los depósitos: una titular por cuenta de Koibox (cada una con su NIF y su TPV).
  // Guía: docs/collectors.md. La clienta paga el depósito con tarjeta al reservar ("card"): cada
  // titular cobra en su TPV de BBVA (Redsys). Mientras no esté REDSYS_ENVIRONMENT=live, todo se cobra
  // en el comercio de pruebas de Redsys. Para salir en real, cada una necesita su `redsys`
  // (número de comercio, terminal y la variable con su clave): ver Lanzamiento · paso a paso.
  payments: {
    defaultCollector: "salon",
    collectors: {
      salon: { label: "The Room Studio", color: "#8a9a7b", deposit: { mode: "card" } },
      amanda: { label: "Amanda", color: "#c9a27e", deposit: { mode: "card" } },
      luz: { label: "The Room Micropigmentación", color: "#7a5c46", deposit: { mode: "card" } },
    },
  },
  // Una cuenta de Koibox por titular: cada cita se guarda en la de quien hace el servicio.
  // Las claves van en Vercel (Settings → Environment Variables), nunca en este archivo.
  koibox: {
    accounts: {
      salon: {
        label: "Cuenta del salón (TR Studio)",
        keyEnv: "KOIBOX_KEY_SALON",
        locations: ["the-room-studio"],
        collector: "salon",
        // Ids de la cuenta de prueba «The Room (pruebas)»: cambiarlos por los de la cuenta real al lanzar
        tags: { paymentPending: 605, depositPaid: 606, paidInFull: 607, depositSaved: 608 },
      },
      amanda: { label: "Cuenta de Amanda", keyEnv: "KOIBOX_KEY_AMANDA", locations: ["the-room-studio"], collector: "amanda" },
      luz: { label: "Cuenta de Luz (TR Micros)", keyEnv: "KOIBOX_KEY_LUZ", locations: ["the-room-micropigmentacion"], collector: "luz" },
    },
  },
  email: {
    // Recordatorio por correo antes de la cita. Si se confirma que Koibox ya los manda
    // en las tres cuentas, poner false para que la clienta no reciba dos.
    reminders: true,
  },
  // Valoraciones: por decidir con las dueñas si se publican solas («auto») o las revisan antes
  // («review») y si sale la profesional. Falta el enlace de Google de cada local:
  //   googleUrls: { "the-room-studio": "https://g.page/r/…/review", "the-room-micropigmentacion": "…" }
  reviews: { enabled: true, publish: "auto", showStaff: true },
  theme: {
    background: "#f7f1ea",
    foreground: "#231f20",
    surface: "#fcfaf7",
    primary: "#231f20",
    primaryForeground: "#f7f1ea",
    secondary: "#e6d8c8",
    secondaryForeground: "#231f20",
    muted: "#efe6dc",
    mutedForeground: "#6b5a4e",
    border: "#dacab7",
    success: "#3f6b4a",
    warning: "#8a6230",
    danger: "#8a3b2e",
    radius: "0.25rem",
    displayFont: "serif",
  },
  contact: {
    whatsapp: "34600000000", // provisional; tu número real va en SALON_WHATSAPP
    instagram: "theroom.estudio",
  },
  // Portada. Sin `src` se pinta gris; con foto: src: "/salons/the-room/hero.webp"
  hero: {
    src: "/salons/the-room/hero.webp",
    width: 1536,
    height: 1024,
    focus: "center 15%",
    mobile: { src: "/salons/the-room/hero-mobile.webp", width: 900, height: 1350 },
    alt: {
      es: "El equipo de The Room en el estudio",
      en: "The Room team at the studio",
    },
    eyebrow: { es: "Estudio en Adeje · Tenerife", en: "Studio in Adeje · Tenerife" },
    title: { es: "Cejas, pestañas y micropigmentación", en: "Brows, lashes and permanent make-up" },
    tagline: {
      es: "Dos estudios en Adeje. Reserva online con la profesional que prefieras.",
      en: "Two studios in Adeje. Book online with the professional you prefer.",
    },
  },
  // «El estudio» en la portada
  aboutPhotos: [
    { src: "/salons/the-room/gallery/estudio-espejos.webp", width: 1080, height: 1080, alt: { es: "Zona de trabajo con espejos", en: "Work area with mirrors" } },
    { src: "/salons/the-room/gallery/estudio-recepcion.webp", width: 1080, height: 1080, alt: { es: "Recepción del estudio", en: "Studio reception" } },
  ],
  gallery: [
    { src: "/salons/the-room/gallery/laminado-antes-despues.jpg", width: 1080, height: 1080, alt: { es: "Laminado de cejas, antes y después", en: "Brow lamination, before and after" } },
    { src: "/salons/the-room/gallery/lifting-antes-despues.webp", width: 1080, height: 1080, alt: { es: "Lifting de pestañas, antes y después", en: "Lash lift, before and after" } },
    { src: "/salons/the-room/gallery/microblading-antes-despues.jpg", width: 1080, height: 1080, alt: { es: "Microblading, antes y después", en: "Microblading, before and after" } },
    { src: "/salons/the-room/gallery/laminado-resultado.webp", width: 1080, height: 1080, alt: { es: "Cejas laminadas, resultado final", en: "Laminated brows, final result" } },
    { src: "/salons/the-room/gallery/lifting-detalle.webp", width: 1080, height: 1080, alt: { es: "Detalle de lifting de pestañas", en: "Close-up of a lash lift" } },
    { src: "/salons/the-room/gallery/microblading-proceso.webp", width: 1080, height: 1080, alt: { es: "Microblading en proceso", en: "Microblading in progress" } },
    { src: "/salons/the-room/gallery/estudio-recepcion.webp", width: 1080, height: 1080, alt: { es: "Recepción del estudio", en: "Studio reception" } },
    { src: "/salons/the-room/gallery/estudio-espejos.webp", width: 1080, height: 1080, alt: { es: "Zona de trabajo con espejos", en: "Work area with mirrors" } },
    { src: "/salons/the-room/gallery/estudio-sur.webp", width: 1080, height: 1080, alt: { es: "Estudio The Room Micropigmentación", en: "The Room Micropigmentación studio" } },
  ],
};

export default config;