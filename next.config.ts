import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";
import { assertProductionAppUrl } from "./lib/app-url";

// El despliegue de producción no sigue sin una APP_URL pública
assertProductionAppUrl();

const withNextIntl = createNextIntlPlugin("./i18n/request.ts");

type RemotePattern = NonNullable<NonNullable<NextConfig["images"]>["remotePatterns"]>[number];

// Autoriza el dominio del bucket (STORAGE_PUBLIC_URL). Con STORAGE_DRIVER=local
// las fotos son rutas relativas y no hace falta nada.
function storageImagePatterns(): RemotePattern[] {
  const base = process.env.STORAGE_PUBLIC_URL;
  if (!base) return [];
  const url = new URL(base);
  return [
    {
      protocol: url.protocol === "http:" ? "http" : "https",
      hostname: url.hostname,
      port: url.port,
      pathname: `${url.pathname.replace(/\/+$/, "")}/**`,
    },
  ];
}

const nextConfig: NextConfig = {
  /* config options here */
  allowedDevOrigins: ["**.devtunnels.ms", "**.trycloudflare.com"],
    experimental: {
    agentFeedback: true,
    serverActions: {
      // Solo en desarrollo: el túnel de VS Code reescribe Origin a localhost:3000
      allowedOrigins:
        process.env.NODE_ENV === "development" ? ["localhost:3000"] : [],
    },
  },
  cacheComponents: true,
  partialPrefetching: true,
  images: {
    remotePatterns: storageImagePatterns(),
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default withNextIntl(nextConfig);