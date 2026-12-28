import {
  pgTable, pgEnum, integer, smallint, text, boolean, timestamp, time,
  primaryKey, check, uuid, index, uniqueIndex
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { user } from "./auth-schema";

export const appointmentStatus = pgEnum("appointment_status", [
  "booked", "completed", "cancelled", "no_show",
  // Reservada por la web, a la espera de que se pague el depósito
  "pending_deposit",
  // El plazo para pagar el depósito venció: el hueco se liberó
  "expired",
]);
export const appointmentSource = pgEnum("appointment_source", [
  "web", "phone", "whatsapp",
  // Creada en Koibox (recepción) y traída al panel con «Gestionar desde la app»
  "koibox",
]);

// Una foto es un archivo en el almacenamiento (la clave) más sus medidas.
// El texto alternativo vive aparte, uno por idioma y obligatorio.
export const photo = pgTable(
  "photo",
  {
    id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
    storageKey: text("storage_key").notNull().unique(),
    width: integer("width").notNull(),
    height: integer("height").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [check("photo_size_positive", sql`${t.width} > 0 AND ${t.height} > 0`)],
);

export const photoTranslation = pgTable(
  "photo_translation",
  {
    photoId: integer("photo_id")
      .notNull()
      .references(() => photo.id, { onDelete: "cascade" }),
    locale: text("locale").notNull(),
    alt: text("alt").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.photoId, t.locale] }),
    check("photo_translation_alt_not_blank", sql`length(btrim(${t.alt})) > 0`),
  ],
);

export const location = pgTable("location", {
  id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
  name: text("name").notNull(),
  address: text("address"),
  phone: text("phone"),
  mapsUrl: text("maps_url"), // enlace "Cómo llegar",
  // Dirección web del local (/locations/<slug>). Opcional: sin slug no hay página propia.
  slug: text("slug").unique(),
  // Si se borra la foto, la entidad se queda sin foto (no se borra)
  photoId: integer("photo_id").references(() => photo.id, { onDelete: "set null" }),
  active: boolean("active").notNull().default(true),
});

// Horario de apertura al público de cada local (no el de las profesionales).
// Un día con turno partido = dos filas, igual que en `schedule`.
export const locationHours = pgTable(
  "location_hours",
  {
    id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
    locationId: integer("location_id")
      .notNull()
      .references(() => location.id, { onDelete: "cascade" }),
    weekday: smallint("weekday").notNull(), // 1 = lunes ... 7 = domingo
    openTime: time("open_time").notNull(),
    closeTime: time("close_time").notNull(),
  },
  (t) => [
    check("location_hours_weekday_range", sql`${t.weekday} BETWEEN 1 AND 7`),
    check("location_hours_close_after_open", sql`${t.closeTime} > ${t.openTime}`),
  ],
);

// Galería de fotos de cada local, en orden. La foto de portada es `location.photoId`.
export const locationPhoto = pgTable(
  "location_photo",
  {
    locationId: integer("location_id")
      .notNull()
      .references(() => location.id, { onDelete: "cascade" }),
    photoId: integer("photo_id")
      .notNull()
      .references(() => photo.id, { onDelete: "cascade" }),
    sortOrder: integer("sort_order").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.locationId, t.photoId] })],
);

// Categorías de la carta: Cejas, Pestañas, Micropigmentación...
export const serviceCategory = pgTable(
  "service_category",
  {
    id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
    name: text("name").notNull(), // nombre interno, de reserva
    sortOrder: integer("sort_order").notNull().default(0),
    // Color de la franja de sus citas en la agenda ("#b0607c"). Vacío = sin franja.
    // Lo elige cada salón (db/category-color.ts).
    color: text("color"),
  },
  (t) => [
    check("service_category_color_hex", sql`${t.color} IS NULL OR ${t.color} ~ '^#[0-9a-f]{6}$'`),
  ],
);

export const serviceCategoryTranslation = pgTable(
  "service_category_translation",
  {
    categoryId: integer("category_id")
      .notNull()
      .references(() => serviceCategory.id, { onDelete: "cascade" }),
    locale: text("locale").notNull(),
    name: text("name").notNull(),
  },
  (t) => [primaryKey({ columns: [t.categoryId, t.locale] })],
);

export const service = pgTable("service", {
  id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
  name: text("name").notNull(),
  durationMin: integer("duration_min").notNull(),
  priceCents: integer("price_cents").notNull(),
  // Si se borra la categoría, el servicio queda sin categoría (no se borra)
  categoryId: integer("category_id").references(() => serviceCategory.id, {
    onDelete: "set null",
  }),
  sortOrder: integer("sort_order").notNull().default(0),
  // true = se reserva hablando antes (no por la web)
  requiresConsultation: boolean("requires_consultation").notNull().default(false),
  // true = aparece en "Nuestros servicios" de la portada
  featured: boolean("featured").notNull().default(false),
  // Si se borra la foto, la entidad se queda sin foto (no se borra)
  photoId: integer("photo_id").references(() => photo.id, { onDelete: "set null" }),
  // Dirección web (/services/<slug>). Opcional: sin slug no hay página propia.
  slug: text("slug").unique(),
  // Depósito (en céntimos) que se pide al reservar por la web. Vacío = sin depósito.
  depositCents: integer("deposit_cents"),
},
(t) => [
  check(
    "service_deposit_positive",
    sql`${t.depositCents} IS NULL OR ${t.depositCents} > 0`,
  ),
]);

export const serviceTranslation = pgTable(
  "service_translation",
  {
    serviceId: integer("service_id")
      .notNull()
      .references(() => service.id, { onDelete: "cascade" }),
    locale: text("locale").notNull(), // "es", "en"...
    name: text("name").notNull(),
    description: text("description"),
    // Texto largo de la página del servicio (párrafos separados por una línea en blanco)
    longDescription: text("long_description"),
  },
  (t) => [primaryKey({ columns: [t.serviceId, t.locale] })],
);

// Galería de fotos de cada servicio, en orden. La foto principal es `service.photoId`.
export const servicePhoto = pgTable(
  "service_photo",
  {
    serviceId: integer("service_id")
      .notNull()
      .references(() => service.id, { onDelete: "cascade" }),
    photoId: integer("photo_id")
      .notNull()
      .references(() => photo.id, { onDelete: "cascade" }),
    sortOrder: integer("sort_order").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.serviceId, t.photoId] })],
);

export const staff = pgTable("staff", {
  id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
  name: text("name").notNull(),
  active: boolean("active").notNull().default(true),
  // Si se borra la foto, la entidad se queda sin foto (no se borra)
  photoId: integer("photo_id").references(() => photo.id, { onDelete: "set null" }),
  // Cuándo se publicó en la página del equipo. Vacío = no se muestra (nadie aparece sin activarlo).
  listedOnTeamAt: timestamp("listed_on_team_at", { withTimezone: true }),
  // Cuenta de Koibox donde se guardan sus citas (una de koibox.accounts del config) y su id de
  // usuaria en esa cuenta. Los dos o ninguno. Se ponen con db/koibox-link.ts.
  koiboxAccount: text("koibox_account"),
  koiboxUserId: integer("koibox_user_id"),
  // Quién cobra los depósitos de sus citas (un id de payments.collectors del config).
  // Vacío = el de su cuenta de Koibox o el de por defecto. Se pone con db/collectors.ts.
  collector: text("collector"),
},
(t) => [
  check(
    "staff_koibox_link_complete",
    sql`(${t.koiboxAccount} IS NULL) = (${t.koiboxUserId} IS NULL)`,
  ),
  check(
    "staff_koibox_account_format",
    sql`${t.koiboxAccount} IS NULL OR ${t.koiboxAccount} ~ '^[a-z][a-z0-9_-]{0,31}$'`,
  ),
  // Una usuaria de Koibox es una sola persona de nuestro equipo
  uniqueIndex("staff_koibox_user_once").on(t.koiboxAccount, t.koiboxUserId),
  check(
    "staff_collector_format",
    sql`${t.collector} IS NULL OR ${t.collector} ~ '^[a-z][a-z0-9_-]{0,31}$'`,
  ),
]);

// Cargo y presentación de cada profesional, por idioma
export const staffTranslation = pgTable(
  "staff_translation",
  {
    staffId: integer("staff_id")
      .notNull()
      .references(() => staff.id, { onDelete: "cascade" }),
    locale: text("locale").notNull(),
    role: text("role"), // "Micropigmentadora", "Estilista de cejas"...
    bio: text("bio"),
  },
  (t) => [primaryKey({ columns: [t.staffId, t.locale] })],
);

// Qué servicios ofrece cada local (precio propio opcional)
export const locationService = pgTable(
  "location_service",
  {
    locationId: integer("location_id").notNull().references(() => location.id),
    serviceId: integer("service_id").notNull().references(() => service.id),
    priceCents: integer("price_cents"), // vacío = usa el precio del servicio
  },
  (t) => [primaryKey({ columns: [t.locationId, t.serviceId] })],
);

// Qué servicios sabe hacer cada profesional
export const staffService = pgTable(
  "staff_service",
  {
    staffId: integer("staff_id").notNull().references(() => staff.id),
    serviceId: integer("service_id").notNull().references(() => service.id),
  },
  (t) => [primaryKey({ columns: [t.staffId, t.serviceId] })],
);

// Id de cada servicio nuestro en cada cuenta de Koibox (cada cuenta tiene sus propios ids).
// Se pone con db/koibox-link.ts.
export const koiboxServiceMap = pgTable(
  "koibox_service_map",
  {
    serviceId: integer("service_id")
      .notNull()
      .references(() => service.id, { onDelete: "cascade" }),
    account: text("account").notNull(),
    koiboxServiceId: integer("koibox_service_id").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.serviceId, t.account] }),
    check("koibox_service_map_account_format", sql`${t.account} ~ '^[a-z][a-z0-9_-]{0,31}$'`),
    check("koibox_service_map_id_positive", sql`${t.koiboxServiceId} > 0`),
  ],
);

export const client = pgTable("client", {
  id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
  name: text("name").notNull(),
  phone: text("phone").notNull(),
  email: text("email"),
  consentAt: timestamp("consent_at", { withTimezone: true }),
  // Pidió que no le preguntemos más por sus citas (enlace al pie del correo de valoración)
  reviewEmailsOffAt: timestamp("review_emails_off_at", { withTimezone: true }),
});

// Cada turno dice en qué local trabaja la profesional
export const schedule = pgTable(
  "schedule",
  {
    id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
    staffId: integer("staff_id").notNull().references(() => staff.id),
    locationId: integer("location_id").notNull().references(() => location.id),
    weekday: smallint("weekday").notNull(), // 1 = lunes ... 7 = domingo
    startTime: time("start_time").notNull(),
    endTime: time("end_time").notNull(),
  },
  (t) => [
    check("weekday_range", sql`${t.weekday} BETWEEN 1 AND 7`),
    check("schedule_end_after_start", sql`${t.endTime} > ${t.startTime}`),
  ],
);

// Las ausencias afectan a la persona, esté donde esté
export const timeOff = pgTable(
  "time_off",
  {
    id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
    staffId: integer("staff_id").notNull().references(() => staff.id),
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
    endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
    reason: text("reason"),
  },
  (t) => [check("time_off_ends_after_starts", sql`${t.endsAt} > ${t.startsAt}`)],
);

export const appointment = pgTable(
  "appointment",
  {
    id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
    clientId: integer("client_id").notNull().references(() => client.id),
    // Nombre y email con que se hizo ESTA reserva. La ficha de clienta se identifica por
    // teléfono y puede tener otro nombre (otra persona con el mismo número, o un cambio):
    // mensajes y panel usan siempre los de la cita.
    clientName: text("client_name").notNull(),
    clientEmail: text("client_email"),
    serviceId: integer("service_id").notNull().references(() => service.id),
    staffId: integer("staff_id").notNull().references(() => staff.id),
    locationId: integer("location_id").notNull().references(() => location.id),
    performedByStaffId: integer("performed_by_staff_id").references(() => staff.id),
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
    endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
    status: appointmentStatus("status").notNull().default("booked"),
    priceAppliedCents: integer("price_applied_cents").notNull(),
    source: appointmentSource("source").notNull(),
    // Idioma en que reservó la clienta (para sus correos). null = sin dato: se usa el del salón.
    locale: text("locale"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    // Depósito pedido al reservar: copia del importe del servicio en ese momento
    depositCents: integer("deposit_cents"),
    // Hasta cuándo se guarda el hueco esperando el pago (solo citas pendientes)
    depositDueAt: timestamp("deposit_due_at", { withTimezone: true }),
    depositPaidAt: timestamp("deposit_paid_at", { withTimezone: true }),
    // Casilla «el depósito no se devuelve» de la reserva web: cuándo la marcó y el texto
    // exacto que vio (con el importe). Las dos o ninguna; las citas sin depósito no la llevan.
    depositTermsAcceptedAt: timestamp("deposit_terms_accepted_at", { withTimezone: true }),
    depositTermsText: text("deposit_terms_text"),
    // Auditoría: quién del equipo validó el depósito / canceló la cita.
    // null = lo hizo la clienta, un script, o es anterior a esta auditoría.
    depositValidatedBy: text("deposit_validated_by").references(() => user.id, {
      onDelete: "set null",
    }),
    cancelledBy: text("cancelled_by").references(() => user.id, { onDelete: "set null" }),
    // Motivo opcional al cancelar (texto libre, corto)
    cancelReason: text("cancel_reason"),
    // La anularon en Koibox (recepción) y lo leímos de allí: cuándo lo vimos. El dinero no se toca
    // solo: si tenía el depósito pagado, el equipo decide en el panel si se devuelve o se guarda.
    cancelledInKoiboxAt: timestamp("cancelled_in_koibox_at", { withTimezone: true }),
    // La cambiaron de hora (o de profesional) en Koibox y lo leímos de allí: cuándo lo vimos
    movedInKoiboxAt: timestamp("moved_in_koibox_at", { withTimezone: true }),
    // Qué cambió esa vez en Koibox: "time" (hora o día), "staff" (profesional) o "both"
    movedInKoiboxChange: text("moved_in_koibox_change"),
    // La marcaron en Koibox como realizada o «perdida» (no vino) y lo leímos de allí: cuándo lo vimos
    statusFromKoiboxAt: timestamp("status_from_koibox_at", { withTimezone: true }),
    // Identificador secreto para la página de confirmación (/booking/confirmed/<token>)
    publicToken: uuid("public_token").notNull().defaultRandom().unique(),
    // Copia de la cita en Koibox: en qué cuenta está y con qué id.
    // `koiboxError` guarda el último fallo al sincronizarla (vacío si fue bien).
    koiboxAccount: text("koibox_account"),
    koiboxAppointmentId: integer("koibox_appointment_id"),
    koiboxSyncedAt: timestamp("koibox_synced_at", { withTimezone: true }),
    koiboxError: text("koibox_error"),
    // Cambio de hora con Koibox: id de la cita de la hora anterior, que falta anular allí.
    // Se vacía en cuanto se anula; si falla, lo recoge el reintento (lib/koibox/pending.ts).
    koiboxPreviousId: integer("koibox_previous_id"),
    // En qué cuenta estaba esa cita anterior (al cambiar de profesional puede ser otra cuenta).
    // Vacía en citas antiguas: entonces es la misma que koibox_account.
    koiboxPreviousAccount: text("koibox_previous_account"),
    // Última vez que se cambió la cita de hora (para el panel)
    rescheduledAt: timestamp("rescheduled_at", { withTimezone: true }),
    // Cuándo se le pidió la valoración. Se apunta antes de enviar el correo: así dos ejecuciones a la
    // vez no se lo mandan dos veces. Si el envío falla, se vacía para reintentarlo.
    reviewAskedAt: timestamp("review_asked_at", { withTimezone: true }),
  },
  (t) => [
    check("ends_after_starts", sql`${t.endsAt} > ${t.startsAt}`),
    check(
      "appointment_deposit_positive",
      sql`${t.depositCents} IS NULL OR ${t.depositCents} > 0`,
    ),
    check(
      "appointment_cancel_reason_length",
      sql`${t.cancelReason} IS NULL OR char_length(${t.cancelReason}) <= 300`,
    ),
    check(
      "appointment_deposit_terms_together",
      sql`(${t.depositTermsAcceptedAt} IS NULL) = (${t.depositTermsText} IS NULL)`,
    ),
    check(
      "appointment_deposit_terms_text_length",
      sql`${t.depositTermsText} IS NULL OR char_length(${t.depositTermsText}) <= 500`,
    ),
    // Una cita pendiente de depósito siempre sabe cuánto y hasta cuándo
    check(
      "appointment_pending_has_deposit",
      sql`${t.status} <> 'pending_deposit' OR (${t.depositCents} IS NOT NULL AND ${t.depositDueAt} IS NOT NULL)`,
    ),
    // Un id de Koibox sin saber de qué cuenta es no sirve
    check(
      "appointment_koibox_id_has_account",
      sql`${t.koiboxAppointmentId} IS NULL OR ${t.koiboxAccount} IS NOT NULL`,
    ),
    check(
      "appointment_koibox_error_length",
      sql`${t.koiboxError} IS NULL OR char_length(${t.koiboxError}) <= 500`,
    ),
    // Cada cita de Koibox corresponde a una sola cita nuestra
    uniqueIndex("appointment_koibox_once").on(t.koiboxAccount, t.koiboxAppointmentId),
  ],
);

// Servicios de una cita, en el orden en que se hacen. Una reserva web lleva uno; recepción puede
// juntar varios (p. ej. laminado y diseño de cejas seguidos). Minutos y precio son los de ese
// momento: si luego cambia la carta, la cita no cambia. La duración REAL de la cita es la suya
// (starts_at–ends_at), que recepción puede ajustar; aquí queda lo que dura cada servicio de base.
// `appointment.service_id` sigue siendo el servicio principal (el de la posición 0).
export const appointmentService = pgTable(
  "appointment_service",
  {
    appointmentId: integer("appointment_id")
      .notNull()
      .references(() => appointment.id, { onDelete: "cascade" }),
    position: smallint("position").notNull(),
    serviceId: integer("service_id").notNull().references(() => service.id),
    durationMin: integer("duration_min").notNull(),
    priceCents: integer("price_cents").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.appointmentId, t.position] }),
    // El mismo servicio no se repite en una cita
    uniqueIndex("appointment_service_once").on(t.appointmentId, t.serviceId),
    check("appointment_service_position_valid", sql`${t.position} >= 0`),
    check("appointment_service_duration_positive", sql`${t.durationMin} > 0`),
    check("appointment_service_price_valid", sql`${t.priceCents} >= 0`),
  ],
);

// Pagos con tarjeta (Redsys). Cada intento de pago es una fila con su número de pedido: si la clienta
// vuelve a intentarlo, es otra fila. "created": la clienta fue a la página de pago y aún no hay
// respuesta · "paid" / "failed": lo que avisó Redsys · "refunded": devuelto desde el panel.
export const paymentStatus = pgEnum("payment_status", ["created", "paid", "failed", "refunded"]);

export const payment = pgTable(
  "payment",
  {
    id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
    appointmentId: integer("appointment_id")
      .notNull()
      .references(() => appointment.id, { onDelete: "cascade" }),
    // Quién cobra (id de payments.collectors) y con qué TPV, tal como era al empezar el pago
    collector: text("collector").notNull(),
    environment: text("environment").notNull(), // "test" (pruebas de Redsys) o "live"
    merchantCode: text("merchant_code").notNull(),
    terminal: smallint("terminal").notNull(),
    // Número de pedido de Redsys (Ds_Merchant_Order): único, 4 cifras y 8 letras o cifras
    orderCode: text("order_code").notNull().unique(),
    amountCents: integer("amount_cents").notNull(),
    status: paymentStatus("status").notNull().default("created"),
    // Lo que respondió Redsys: Ds_Response (0–99 = pagado) y el código de autorización del banco
    responseCode: integer("response_code"),
    authCode: text("auth_code"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    // Cuándo llegó el aviso de Redsys (pagado o denegado)
    notifiedAt: timestamp("notified_at", { withTimezone: true }),
    refundedAt: timestamp("refunded_at", { withTimezone: true }),
    // Quién del equipo hizo la devolución (auditoría). null = un script, o se borró ese usuario.
    refundedBy: text("refunded_by").references(() => user.id, { onDelete: "set null" }),
    // Cobrado cuando la cita ya no esperaba el depósito (caducó, se anuló o ya estaba pagada):
    // el panel lo marca para revisarlo y, si toca, devolverlo
    paidLateAt: timestamp("paid_late_at", { withTimezone: true }),
    // Cuadre con Koibox (lib/koibox-sales.ts): lo que vimos la última vez en sus ventas, cuándo y
    // con qué venta. Ver SaleCheck en lib/koibox/sales.ts.
    koiboxCheck: text("koibox_check"),
    koiboxCheckedAt: timestamp("koibox_checked_at", { withTimezone: true }),
    koiboxSaleId: integer("koibox_sale_id"),
    // Marcado a mano como cuadrado en Koibox (para lo que la lectura no ve, p. ej. una venta «Mixto»)
    reconciledAt: timestamp("reconciled_at", { withTimezone: true }),
    reconciledBy: text("reconciled_by").references(() => user.id, { onDelete: "set null" }),
  },
  (t) => [
    index("payment_appointment_idx").on(t.appointmentId),
    check("payment_amount_positive", sql`${t.amountCents} > 0`),
    check("payment_environment_valid", sql`${t.environment} IN ('test', 'live')`),
    check("payment_order_code_format", sql`${t.orderCode} ~ '^[0-9]{4}[0-9A-Za-z]{8}$'`),
    check("payment_terminal_valid", sql`${t.terminal} BETWEEN 1 AND 999`),
    // Un pago con respuesta de Redsys sabe cuándo llegó
    check(
      "payment_notified_has_time",
      sql`${t.status} = 'created' OR ${t.notifiedAt} IS NOT NULL`,
    ),
    check("payment_refunded_has_time", sql`${t.status} <> 'refunded' OR ${t.refundedAt} IS NOT NULL`),
    check(
      "payment_koibox_check_valid",
      sql`${t.koiboxCheck} IS NULL OR ${t.koiboxCheck} IN ('online', 'not_online', 'no_sale', 'refund_pending', 'refund_done')`,
    ),
  ],
);

// Depósitos guardados: lo que se le guarda a una clienta que anuló a tiempo con el depósito pagado.
// Uno por categoría de la cita anulada (cejas y pestañas son dos). Vale para otra cita de la misma
// categoría y del mismo cobrador (el dinero está en su TPV) hasta `expiresAt`.
export const depositCredit = pgTable(
  "deposit_credit",
  {
    id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
    clientId: integer("client_id")
      .notNull()
      .references(() => client.id, { onDelete: "cascade" }),
    // La cita de la que sale (anulada a tiempo, o cobrada entera en caja)
    sourceAppointmentId: integer("source_appointment_id")
      .notNull()
      .references(() => appointment.id, { onDelete: "cascade" }),
    amountCents: integer("amount_cents").notNull(),
    // Categoría de servicios para la que vale (null = un servicio sin categoría: vale para ese servicio)
    categoryId: integer("category_id").references(() => serviceCategory.id, { onDelete: "set null" }),
    serviceId: integer("service_id").references(() => service.id, { onDelete: "set null" }),
    collector: text("collector").notNull(), // id de payments.collectors
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    // Cuándo y en qué cita se usó
    usedAt: timestamp("used_at", { withTimezone: true }),
    usedAppointmentId: integer("used_appointment_id").references(() => appointment.id, { onDelete: "set null" }),
    // Por qué se guardó: "cancelled" (anulada a tiempo) o "paid_in_full" (pagó el servicio entero en caja)
    origin: text("origin").notNull().default("cancelled"),
    // Quién del equipo lo guardó. null = la clienta al anular, un script, o se borró ese usuario.
    createdBy: text("created_by").references(() => user.id, { onDelete: "set null" }),
  },
  (t) => [
    index("deposit_credit_client_idx").on(t.clientId),
    check("deposit_credit_origin_valid", sql`${t.origin} IN ('cancelled', 'paid_in_full')`),
    index("deposit_credit_source_idx").on(t.sourceAppointmentId),
    check("deposit_credit_amount_positive", sql`${t.amountCents} > 0`),
    check("deposit_credit_expires_after_created", sql`${t.expiresAt} > ${t.createdAt}`),
    // Una cita de uso sin fecha de uso no tiene sentido (al revés sí: si se borra esa cita)
    check("deposit_credit_used_has_time", sql`${t.usedAppointmentId} IS NULL OR ${t.usedAt} IS NOT NULL`),
  ],
);

// Códigos para usar un depósito guardado al reservar: se mandan al correo de la cita de la que salió
// el depósito. Solo se guarda el resumen (hash) del código. `publicId` es lo que ve el navegador.
// Tras verificarlo, `proofHash` es la prueba que lleva el formulario de reserva (vale una vez).
export const depositCode = pgTable(
  "deposit_code",
  {
    id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
    publicId: uuid("public_id").notNull().defaultRandom().unique(),
    clientId: integer("client_id")
      .notNull()
      .references(() => client.id, { onDelete: "cascade" }),
    email: text("email").notNull(), // adonde se mandó (en minúsculas)
    codeHash: text("code_hash").notNull(),
    salt: text("salt").notNull(),
    attempts: smallint("attempts").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    // Tras 5 intentos fallidos, hasta cuándo no se puede pedir ni comprobar otro código
    lockedUntil: timestamp("locked_until", { withTimezone: true }),
    verifiedAt: timestamp("verified_at", { withTimezone: true }),
    proofHash: text("proof_hash").unique(),
    consumedAt: timestamp("consumed_at", { withTimezone: true }),
  },
  (t) => [
    index("deposit_code_client_idx").on(t.clientId, t.createdAt),
    check("deposit_code_attempts_valid", sql`${t.attempts} >= 0`),
    check("deposit_code_proof_after_verified", sql`${t.proofHash} IS NULL OR ${t.verifiedAt} IS NOT NULL`),
  ],
);

// Correos enviados a las clientas: qué se mandó, a quién y cómo fue
export const emailKind = pgEnum("email_kind", [
  "confirmation", "cancellation", "reminder", "rescheduled",
  // Se le guardó el depósito al cobrarle el servicio entero en caja
  "deposit_saved",
  // Cita creada en el panel con enlace de pago: falta el depósito (lleva el enlace y el plazo)
  "deposit_pending",
  // Al día siguiente de la cita: ¿qué tal fue? (lib/email/review-requests.ts)
  "review_request",
]);
export const emailStatus = pgEnum("email_status", ["pending", "sent", "failed"]);

export const emailLog = pgTable(
  "email_log",
  {
    id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
    appointmentId: integer("appointment_id")
      .notNull()
      .references(() => appointment.id, { onDelete: "cascade" }),
    kind: emailKind("kind").notNull(),
    toEmail: text("to_email").notNull(),
    status: emailStatus("status").notNull().default("pending"),
    // Identificador que devuelve el proveedor (Resend) cuando se envió
    providerId: text("provider_id"),
    error: text("error"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    sentAt: timestamp("sent_at", { withTimezone: true }),
  },
  (t) => [
    index("email_log_appointment_idx").on(t.appointmentId),
    // Un recordatorio por cita: la fila "pending" o "sent" actúa como reserva y evita
    // duplicados si dos ejecuciones coinciden. Una fila "failed" no bloquea el reintento.
    uniqueIndex("email_log_reminder_once")
      .on(t.appointmentId)
      .where(sql`${t.kind} = 'reminder' AND ${t.status} <> 'failed'`),
  ],
);

// Valoración de una cita: una por cita, la escribe la clienta desde su enlace. Las estrellas de las
// que no son «solo para el salón» cuentan siempre en la media de la web; ocultar (o no aprobar
// todavía) solo quita el comentario, para que la media no se pueda maquillar.
export const review = pgTable(
  "review",
  {
    id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
    appointmentId: integer("appointment_id")
      .notNull()
      .unique()
      .references(() => appointment.id, { onDelete: "cascade" }),
    stars: smallint("stars").notNull(),
    comment: text("comment"),
    // "web" (con nombre e inicial), "anonymous" (en la web sin nombre) o "private" (solo el salón)
    visibility: text("visibility").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    // Desde cuándo puede verse el comentario. Con reviews.publish "review", vacío hasta aprobarlo.
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    reply: text("reply"),
    repliedAt: timestamp("replied_at", { withTimezone: true }),
    repliedBy: text("replied_by").references(() => user.id, { onDelete: "set null" }),
    hiddenAt: timestamp("hidden_at", { withTimezone: true }),
    hiddenReason: text("hidden_reason"), // "insults" o "personal_data"
    hiddenBy: text("hidden_by").references(() => user.id, { onDelete: "set null" }),
    // El equipo ya la vio y no le queda nada por hacer (respondida, ocultada o marcada a mano)
    handledAt: timestamp("handled_at", { withTimezone: true }),
  },
  (t) => [
    index("review_created_idx").on(t.createdAt),
    check("review_stars_range", sql`${t.stars} BETWEEN 1 AND 5`),
    check("review_visibility_valid", sql`${t.visibility} IN ('web', 'anonymous', 'private')`),
    check("review_comment_length", sql`${t.comment} IS NULL OR char_length(${t.comment}) BETWEEN 1 AND 600`),
    check("review_reply_length", sql`${t.reply} IS NULL OR char_length(${t.reply}) BETWEEN 1 AND 600`),
    // Ocultar exige un motivo de los permitidos
    check(
      "review_hidden_has_reason",
      sql`(${t.hiddenAt} IS NULL AND ${t.hiddenReason} IS NULL) OR (${t.hiddenAt} IS NOT NULL AND ${t.hiddenReason} IN ('insults', 'personal_data') AND ${t.hiddenReason} IS NOT NULL)`,
    ),
  ],
);

export * from "./auth-schema";