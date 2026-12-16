// CSV para abrir con Excel en español: separado por «;», con la marca UTF-8 (BOM) para que
// las tildes salgan bien, y saltos de línea CRLF. Los textos con «;», comillas o saltos van
// entre comillas (las comillas de dentro, dobladas).
const SEP = ";";

export type CsvValue = string | number | null | undefined;

function cell(v: CsvValue): string {
  if (v === null || v === undefined) return "";
  const s = String(v);
  return /[";\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(header: string[], rows: CsvValue[][]): string {
  const lines = [header, ...rows].map((r) => r.map(cell).join(SEP));
  return `﻿${lines.join("\r\n")}\r\n`;
}

// 4550 -> "45,50" (con coma, como lo espera Excel en español); null -> ""
export function csvMoney(cents: number | null | undefined): string {
  if (cents === null || cents === undefined) return "";
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(cents);
  return `${sign}${Math.floor(abs / 100)},${String(abs % 100).padStart(2, "0")}`;
}
