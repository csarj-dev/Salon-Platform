// Datos estructurados para buscadores (schema.org en JSON-LD). No se ven en la página.
// El "<" se escapa para que un texto con "</script>" no pueda cerrar la etiqueta.
export function JsonLd({ data }: { data: Record<string, unknown> | Record<string, unknown>[] }) {
  return (
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: JSON.stringify(data).replace(/</g, "\\u003c") }}
    />
  );
}
