CREATE TABLE "forms_challenges" (
	"salt" text PRIMARY KEY NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "forms_submissions" ADD COLUMN "confirmation_sent_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "forms_forms" ADD COLUMN "confirm" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "forms_forms_versions" ADD COLUMN "confirm" boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE INDEX "forms_challenges_expires_idx" ON "forms_challenges" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "forms_submissions_ip_created_idx" ON "forms_submissions" USING btree ("ip_hash","created_at");