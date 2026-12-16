// Formas de la API de Koibox que usamos (https://docs.koibox.cloud/en/api-ref/koibox/).
// Los nombres de los tipos son nuestros (inglés); los CAMPOS van en español porque son
// los que envía y espera Koibox. Solo están los que leemos o escribimos.
// Ojo: no hay sandbox. Los campos salen de la documentación y se confirman con la
// primera clave Platinum (npx tsx db/koibox-try.ts).

// Muchos campos llegan como objeto ({ value, text }) o como número, según el endpoint
export type KoiboxRef = number | { value?: number; id?: number; text?: string; nombre?: string };

// La clienta dentro de una cita (GET /api/agenda/): además de { value, text }, sus datos de contacto
export type KoiboxClientRef =
  | number
  | { value?: number; id?: number; text?: string; nombre?: string; movil?: string | null; prefijo_tel?: string | null; email?: string | null };

// Página de resultados: Koibox devuelve como mucho 50 por página
export type KoiboxPage<T> = {
  count: number;
  next: string | null;
  previous: string | null;
  results: T[];
};

// GET /api/api-key/me/
export type KoiboxKeyInfo = {
  name: string;
  centro: number;
  centro_slug: string;
};

// GET /api/servicios/
export type KoiboxService = {
  id: number;
  referencia?: string;
  nombre: string;
  duracion: string; // "01:00:00"
  precio?: string | number | null; // "45.00"
  is_active?: boolean;
  is_disponible_online?: boolean;
  secure_payment_amount?: number | null;
  users: KoiboxRef[]; // profesionales que lo hacen
};

// GET /api/agenda/horas-disponibles/
export type KoiboxAvailableTime = {
  user: number;
  hora: string; // "HH:mm"
};

// GET/POST /api/clientes/
export type KoiboxClient = {
  id: number;
  nombre: string;
  apellido1?: string | null;
  movil?: string | null;
  prefijo_tel?: string | null;
  email?: string | null;
  notas?: string | null; // notas de la clienta (del salón): no las tocamos
};

export type KoiboxClientInput = {
  nombre: string;
  apellido1?: string;
  movil: string;
  prefijo_tel?: string;
  email?: string;
  // Avisos de la cita (recordatorios de Koibox): sí. Publicidad y encuestas: no,
  // porque la clienta no lo ha aceptado al reservar en la web.
  is_agree_notificaciones_email?: boolean;
  is_agree_notificaciones_sms?: boolean;
  is_suscrito_newsletter?: boolean;
  is_suscrito_encuestas?: boolean;
};

// Etiqueta de una cita. Para escribirla, Koibox quiere su id (un número): su documentación dice
// que acepta objetos, pero la API real los rechaza («Se esperaba valor de clave primaria y se
// recibió dict»). Al leer puede venir como número o como objeto: se aceptan las dos formas.
export type KoiboxTagRef = number | { id?: number | null; name?: string | null };

// GET/POST /api/agenda/
export type KoiboxAppointment = {
  id: number;
  titulo: string;
  fecha: string; // "YYYY-MM-DD", hora local del centro
  hora_inicio: string; // "HH:mm:ss"
  hora_fin: string | null;
  // Lo de la web va en `observaciones`, que es de cada cita (Koibox lo enseña en la ficha y al pasar
  // el ratón). `notas` NO es de la cita: son las notas de la clienta, compartidas por todas sus
  // citas (la pestaña «Notas del cliente»). No lo escribimos nunca, para no pisar lo del salón.
  observaciones?: string | null;
  notas?: string | null;
  user: KoiboxRef;
  cliente?: KoiboxClientRef | null;
  estado?: KoiboxRef | null;
  servicios?: unknown;
  tags?: KoiboxTagRef[];
  venta?: number | null;
  origen?: string;
};

export type KoiboxAppointmentInput = {
  titulo: string;
  fecha: string;
  hora_inicio: string;
  hora_fin: string;
  user: number;
  cliente: number;
  servicios: number[];
  estado: number;
  observaciones?: string;
  tags?: number[]; // ids de las etiquetas
};

// PATCH /api/agenda/{id}/ («Actualizar una cita» en su documentación; Koibox confirmó el 4-dic que es la
// forma correcta de modificar y anular citas)
// Koibox pide siempre la hora de fin (el cliente la completa leyendo la cita si no viene).
export type KoiboxAppointmentPatch = {
  // Koibox marca título y profesional como obligatorios: el cliente manda los que ya tiene la cita
  titulo?: string;
  user?: number; // id de la profesional (cambiarla mueve la cita a su agenda)
  fecha?: string;
  hora_inicio?: string;
  hora_fin?: string;
  estado?: number;
  observaciones?: string;
  tags?: number[]; // ids de las etiquetas
};

// GET /api/horarios/: turno semanal de una profesional (o del centro, con user null).
// Con `week` y `year` vacíos es su horario de siempre; con valor, solo para esa semana.
// Cada día es un tramo { hora_inicio, hora_fin } o null si no trabaja. Por si Koibox
// devuelve turno partido, también aceptamos una lista de tramos.
export type KoiboxShift = { hora_inicio: string; hora_fin: string }; // "09:00:00"
export type KoiboxScheduleDay = KoiboxShift | KoiboxShift[] | null;

export type KoiboxSchedule = {
  id: number;
  user: number | null;
  centro: number | null;
  week: string | null; // "01".."53"
  year: string | null; // "2026"
  lunes: KoiboxScheduleDay;
  martes: KoiboxScheduleDay;
  miercoles: KoiboxScheduleDay;
  jueves: KoiboxScheduleDay;
  viernes: KoiboxScheduleDay;
  sabado: KoiboxScheduleDay;
  domingo: KoiboxScheduleDay;
};

// GET /api/bloqueos/: tramo en el que una profesional no atiende (ausencia, descanso...).
// `recurrencia`: none, day_1___ (cada día), week_1___ (cada semana), week_2___ (cada dos
// semanas) o month_1___ (cada mes), siempre a partir de `fecha`.
export type KoiboxBlock = {
  id: number;
  user: number;
  fecha: string; // "YYYY-MM-DD"
  hora_inicio: string; // "HH:mm:ss"
  hora_fin: string;
  titulo?: string;
  recurrencia?: string | null;
  is_online?: boolean;
};

// GET /api/ventas/ (solo lectura: Koibox no deja crear ventas por la API, respuesta de nov. 2026).
// Una venta tiene una sola forma de pago; «Mixto» solo separa efectivo y tarjeta.
export type KoiboxSale = {
  id: number;
  fecha?: string;
  total: number; // euros, con impuestos y descuentos
  forma_pago: KoiboxRef | null; // 8 = Online
  is_pagada?: boolean;
  is_rectificada?: boolean; // se hizo una venta rectificativa de esta
  venta_original_rectificar?: number | null; // esta es la rectificativa de esa venta
  cita?: number | null; // id de la cita en Koibox
};

// Saca el número de un campo que puede venir como objeto o como número
export function refId(ref: KoiboxRef | null | undefined): number | null {
  if (ref == null) return null;
  if (typeof ref === "number") return ref;
  return ref.value ?? ref.id ?? null;
}

// Y el nombre, si viene como objeto
export function refText(ref: KoiboxRef | null | undefined): string | null {
  if (ref == null || typeof ref === "number") return null;
  return ref.text ?? ref.nombre ?? null;
}

// Avisos de Koibox (webhooks): POST /api/webhook-subscriptions/. Solo los de citas nos interesan.
export type KoiboxWebhookEvent = "CITA_CREATED" | "CITA_UPDATED";
export type KoiboxWebhook = {
  id: number;
  url: string;
  event: string;
  is_active: boolean;
  is_application_managed?: boolean;
  managing_application?: string | null;
};
export type KoiboxWebhookInput = {
  url: string;
  event: KoiboxWebhookEvent;
  is_active: boolean;
  // Gestionado por la app: el panel de Koibox no deja desactivarlo (solo la API)
  is_application_managed: boolean;
  managing_application: string;
};
