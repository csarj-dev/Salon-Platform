ALTER TABLE "payment" ADD COLUMN "koibox_check" text;--> statement-breakpoint
ALTER TABLE "payment" ADD COLUMN "koibox_checked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "payment" ADD COLUMN "koibox_sale_id" integer;--> statement-breakpoint
ALTER TABLE "payment" ADD COLUMN "reconciled_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "payment" ADD COLUMN "reconciled_by" text;--> statement-breakpoint
ALTER TABLE "payment" ADD CONSTRAINT "payment_reconciled_by_user_id_fk" FOREIGN KEY ("reconciled_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment" ADD CONSTRAINT "payment_koibox_check_valid" CHECK ("payment"."koibox_check" IS NULL OR "payment"."koibox_check" IN ('online', 'not_online', 'no_sale', 'refund_pending', 'refund_done'));