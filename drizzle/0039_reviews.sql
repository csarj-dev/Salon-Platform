ALTER TYPE "public"."email_kind" ADD VALUE 'review_request';--> statement-breakpoint
CREATE TABLE "review" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "review_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"appointment_id" integer NOT NULL,
	"stars" smallint NOT NULL,
	"comment" text,
	"visibility" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"approved_at" timestamp with time zone,
	"reply" text,
	"replied_at" timestamp with time zone,
	"replied_by" text,
	"hidden_at" timestamp with time zone,
	"hidden_reason" text,
	"hidden_by" text,
	"handled_at" timestamp with time zone,
	CONSTRAINT "review_appointment_id_unique" UNIQUE("appointment_id"),
	CONSTRAINT "review_stars_range" CHECK ("review"."stars" BETWEEN 1 AND 5),
	CONSTRAINT "review_visibility_valid" CHECK ("review"."visibility" IN ('web', 'anonymous', 'private')),
	CONSTRAINT "review_comment_length" CHECK ("review"."comment" IS NULL OR char_length("review"."comment") BETWEEN 1 AND 600),
	CONSTRAINT "review_reply_length" CHECK ("review"."reply" IS NULL OR char_length("review"."reply") BETWEEN 1 AND 600),
	CONSTRAINT "review_hidden_has_reason" CHECK (("review"."hidden_at" IS NULL AND "review"."hidden_reason" IS NULL) OR ("review"."hidden_at" IS NOT NULL AND "review"."hidden_reason" IN ('insults', 'personal_data') AND "review"."hidden_reason" IS NOT NULL))
);
--> statement-breakpoint
ALTER TABLE "appointment" ADD COLUMN "review_asked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "client" ADD COLUMN "review_emails_off_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "review" ADD CONSTRAINT "review_appointment_id_appointment_id_fk" FOREIGN KEY ("appointment_id") REFERENCES "public"."appointment"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review" ADD CONSTRAINT "review_replied_by_user_id_fk" FOREIGN KEY ("replied_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review" ADD CONSTRAINT "review_hidden_by_user_id_fk" FOREIGN KEY ("hidden_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "review_created_idx" ON "review" USING btree ("created_at");