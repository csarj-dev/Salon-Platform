"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useSearchParams } from "next/navigation";
import { useRouter } from "@/i18n/navigation";

const DEBOUNCE_MS = 300;

// Búsqueda (?q) y filtros de una lista del panel, en la URL. `drop`: parámetros que se quitan al
// buscar o filtrar.
export function useUrlFilters(path: string, drop: readonly string[] = []) {
  const router = useRouter();
  const params = useSearchParams();
  const [pending, startTransition] = useTransition();
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const urlQ = params.get("q") ?? "";
  const [text, setText] = useState(urlQ);
  const [sent, setSent] = useState(urlQ); // lo último que esta caja puso en la URL
  const [seenQ, setSeenQ] = useState(urlQ);
  // La URL cambió por otro lado ("Quitar filtros", una pestaña…): la caja se pone al día
  if (urlQ !== seenQ) {
    setSeenQ(urlQ);
    if (urlQ !== sent) {
      setText(urlQ);
      setSent(urlQ);
    }
  }

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  function navigate(changes: Record<string, string | null>) {
    const next = new URLSearchParams(params.toString());
    for (const [key, value] of Object.entries(changes)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    for (const key of drop) next.delete(key);
    const qs = next.toString();
    startTransition(() => router.replace(`${path}${qs ? `?${qs}` : ""}`, { scroll: false }));
  }

  function onText(value: string) {
    setText(value);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      const q = value.trim();
      setSent(q);
      navigate({ q: q || null });
    }, DEBOUNCE_MS);
  }

  return { params, pending, text, onText, navigate };
}
