// Dirección pública de la web (sin barra final). Se usa en los enlaces de los correos.
// En producción: APP_URL=https://tu-dominio. En local cae a http://localhost:3000.
export function appUrl(env: Record<string, string | undefined> = process.env): string {
  const raw = env.APP_URL?.trim();
  return (raw && raw.length > 0 ? raw : "http://localhost:3000").replace(/\/+$/, "");
}

// Página de una cita para la clienta (su enlace secreto): verla, pagar el depósito, cambiarla…
export function appointmentUrl(
  publicToken: string,
  locale: string,
  env: Record<string, string | undefined> = process.env,
): string {
  return `${appUrl(env)}/${locale}/booking/confirmed/${publicToken}`;
}

// Página para valorar una cita (el mismo enlace secreto), y la de no recibir más esos correos
export function reviewUrl(
  publicToken: string,
  locale: string,
  env: Record<string, string | undefined> = process.env,
): string {
  return `${appUrl(env)}/${locale}/review/${publicToken}`;
}

const LOCAL_HOST = /^(localhost|.+\.localhost|127(\.\d+){3}|0\.0\.0\.0|\[::1?\])$/;

// Corta el despliegue de producción (Vercel) si APP_URL falta, no es una dirección válida o apunta
// a este ordenador: sin ella, los enlaces de pago y los avisos de Redsys saldrían a localhost sin
// avisar. Se llama desde next.config.ts. En local y en las previews no hace nada.
export function assertProductionAppUrl(env: Record<string, string | undefined> = process.env): void {
  if (env.VERCEL_ENV !== "production") return;
  const raw = env.APP_URL?.trim();
  const fix = "Ponla en Vercel (Production) con el dominio público, p. ej. https://tu-dominio, y vuelve a desplegar.";
  if (!raw) throw new Error(`Falta APP_URL. ${fix}`);
  if (!/^https?:\/\//i.test(raw) || !URL.canParse(raw)) {
    throw new Error(`APP_URL no es una dirección válida (${raw}). ${fix}`);
  }
  if (LOCAL_HOST.test(new URL(raw).hostname)) throw new Error(`APP_URL apunta a este ordenador (${raw}). ${fix}`);
}
