import type { ReactNode } from "react";

type Props = {
  title: string;
  id?: string; // ancla para enlaces como /#locales
  /** Enlace o acción a la derecha del título («Ver carta y precios →») */
  action?: ReactNode;
  className?: string;
  children: ReactNode;
};

export function Section({ title, id, action, className, children }: Props) {
  return (
    // scroll-mt-20: al saltar a un ancla, deja sitio para la cabecera fija
    <section id={id} className={className ?? "scroll-mt-20 py-10 md:py-14"}>
      <div className="mb-6 flex flex-wrap items-baseline justify-between gap-x-6 gap-y-2">
        <h2 className="font-display text-3xl font-semibold tracking-tight md:text-4xl">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}
