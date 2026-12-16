// Un solo formato para los móviles de las clientas: «+<prefijo><número>», sin espacios.
// Así «641983016», «+34 641 98 30 16» y «0034641983016» son la misma clienta.
// `countryCode` es el prefijo del salón sin «+» (config.phoneCountryCode, p. ej. "34").
import { splitPhone } from "./koibox/phone";

// Cifras de un número nacional sin prefijo: menos que esto con el prefijo delante es que el
// «34…» es parte del número, no el prefijo (en España los móviles tienen 9 cifras)
const MIN_NATIONAL_DIGITS = 9;

// "641983016" | "+34 641-983-016" | "0034641983016" | "34641983016" -> "+34641983016"
// Con prefijo de otro país ("+44…", "0044…") se queda ese prefijo.
export function normalizePhone(raw: string, countryCode: string): string {
  let digits = raw.replace(/[^\d+]/g, "");
  if (digits.startsWith("00")) digits = `+${digits.slice(2)}`;
  if (digits.startsWith("+")) return `+${digits.slice(1).replace(/\+/g, "")}`;
  digits = digits.replace(/\+/g, "");
  // Escrito con el prefijo pero sin «+»: «34641983016»
  if (digits.startsWith(countryCode) && digits.length >= countryCode.length + MIN_NATIONAL_DIGITS) {
    return `+${digits}`;
  }
  return `+${countryCode}${digits}`;
}

// Las formas en que puede estar guardado ese móvil en datos de antes de normalizar, para
// encontrar a la clienta: la normalizada primero
export function phoneLookupKeys(raw: string, countryCode: string): string[] {
  const canonical = normalizePhone(raw, countryCode);
  const { number, prefix } = splitPhone(canonical, countryCode);
  const keys = [canonical, `00${canonical.slice(1)}`, canonical.slice(1)];
  if (prefix) keys.push(number); // nacional, sin prefijo
  return [...new Set(keys)];
}

// Para enseñar o exportar: «641 983 016» si es del país del salón; si no, «00 447700900123»
// (con espacios: Excel no lo convierte en número ni pierde el «+» o los ceros de delante)
export function displayPhone(phone: string, countryCode: string): string {
  const canonical = normalizePhone(phone, countryCode);
  const { number, prefix } = splitPhone(canonical, countryCode);
  if (prefix) return /^\d{9}$/.test(number) ? number.replace(/(\d{3})(\d{3})(\d{3})/, "$1 $2 $3") : number;
  return `00 ${number}`;
}
