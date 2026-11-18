CREATE TABLE "forms_contracts" (
	"form_id" uuid NOT NULL,
	"version_id" uuid NOT NULL,
	"key" text NOT NULL,
	"schema" jsonb NOT NULL,
	"fields" jsonb NOT NULL,
	"published_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "forms_contracts_form_id_version_id_pk" PRIMARY KEY("form_id","version_id")
);
--> statement-breakpoint
CREATE TABLE "forms_submissions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"form_id" uuid NOT NULL,
	"version_id" uuid NOT NULL,
	"answers" jsonb NOT NULL,
	"language" text,
	"contact_id" uuid,
	"page_id" uuid,
	"ip_hash" text,
	"consent" jsonb,
	"read" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "forms_forms" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"title" text,
	"key" text,
	"submit_label" text,
	"success_message" text,
	"consent" text,
	"notify" text,
	"status" "entry_status" DEFAULT 'draft' NOT NULL,
	"latest_version_id" uuid,
	"published_version_id" uuid,
	"published_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "forms_forms_key_unique" UNIQUE("key"),
	CONSTRAINT "forms_forms_published_version" CHECK ("forms_forms"."status" <> 'published' or "forms_forms"."published_version_id" is not null)
);
--> statement-breakpoint
CREATE TABLE "forms_forms_fields" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"position" integer NOT NULL,
	"parent_id" uuid NOT NULL,
	"label" text,
	"kind" text,
	"required" boolean DEFAULT false NOT NULL,
	"help" text,
	"key" text,
	"role" text,
	CONSTRAINT "forms_forms_fields_kind_check" CHECK ("forms_forms_fields"."kind" in ('text', 'textarea', 'email', 'phone', 'number', 'date', 'select', 'radio', 'checkbox')),
	CONSTRAINT "forms_forms_fields_role_check" CHECK ("forms_forms_fields"."role" in ('email', 'name', 'given-name', 'family-name', 'tel', 'organization', 'street-address', 'postal-code', 'address-level2', 'country-name'))
);
--> statement-breakpoint
CREATE TABLE "forms_forms_fields_choices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"position" integer NOT NULL,
	"parent_id" uuid NOT NULL,
	"label" text,
	"key" text
);
--> statement-breakpoint
CREATE TABLE "forms_forms_fields_choices_locales" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"locale" text NOT NULL,
	"parent_id" uuid NOT NULL,
	"label" text
);
--> statement-breakpoint
CREATE TABLE "forms_forms_fields_locales" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"locale" text NOT NULL,
	"parent_id" uuid NOT NULL,
	"label" text,
	"help" text
);
--> statement-breakpoint
CREATE TABLE "forms_forms_locales" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"locale" text NOT NULL,
	"parent_id" uuid NOT NULL,
	"title" text,
	"submit_label" text,
	"success_message" text,
	"consent" text
);
--> statement-breakpoint
CREATE TABLE "forms_forms_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"version_note" text,
	"version_author_id" uuid,
	"version_created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"parent_id" uuid NOT NULL,
	"title" text,
	"key" text,
	"submit_label" text,
	"success_message" text,
	"consent" text,
	"notify" text
);
--> statement-breakpoint
CREATE TABLE "forms_forms_versions_fields" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"position" integer NOT NULL,
	"parent_id" uuid NOT NULL,
	"label" text,
	"kind" text,
	"required" boolean DEFAULT false NOT NULL,
	"help" text,
	"key" text,
	"role" text
);
--> statement-breakpoint
CREATE TABLE "forms_forms_versions_fields_choices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"position" integer NOT NULL,
	"parent_id" uuid NOT NULL,
	"label" text,
	"key" text
);
--> statement-breakpoint
CREATE TABLE "forms_forms_versions_fields_choices_locales" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"locale" text NOT NULL,
	"parent_id" uuid NOT NULL,
	"label" text
);
--> statement-breakpoint
CREATE TABLE "forms_forms_versions_fields_locales" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"locale" text NOT NULL,
	"parent_id" uuid NOT NULL,
	"label" text,
	"help" text
);
--> statement-breakpoint
CREATE TABLE "forms_forms_versions_locales" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"locale" text NOT NULL,
	"parent_id" uuid NOT NULL,
	"title" text,
	"submit_label" text,
	"success_message" text,
	"consent" text
);
--> statement-breakpoint
ALTER TABLE "forms_submissions" ADD CONSTRAINT "forms_submissions_contact_id_contacts_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."contacts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "forms_forms" ADD CONSTRAINT "forms_forms_latest_version_id_forms_forms_versions_id_fk" FOREIGN KEY ("latest_version_id") REFERENCES "public"."forms_forms_versions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "forms_forms" ADD CONSTRAINT "forms_forms_published_version_id_forms_forms_versions_id_fk" FOREIGN KEY ("published_version_id") REFERENCES "public"."forms_forms_versions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "forms_forms" ADD CONSTRAINT "forms_forms_created_by_team_members_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "forms_forms" ADD CONSTRAINT "forms_forms_updated_by_team_members_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "forms_forms_fields" ADD CONSTRAINT "forms_forms_fields_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."forms_forms"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "forms_forms_fields_choices" ADD CONSTRAINT "forms_forms_fields_choices_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."forms_forms_fields"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "forms_forms_fields_choices_locales" ADD CONSTRAINT "forms_forms_fields_choices_locales_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."forms_forms_fields_choices"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "forms_forms_fields_locales" ADD CONSTRAINT "forms_forms_fields_locales_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."forms_forms_fields"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "forms_forms_locales" ADD CONSTRAINT "forms_forms_locales_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."forms_forms"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "forms_forms_versions" ADD CONSTRAINT "forms_forms_versions_version_author_id_team_members_id_fk" FOREIGN KEY ("version_author_id") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "forms_forms_versions" ADD CONSTRAINT "forms_forms_versions_parent_id_forms_forms_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."forms_forms"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "forms_forms_versions_fields" ADD CONSTRAINT "forms_forms_versions_fields_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."forms_forms_versions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "forms_forms_versions_fields_choices" ADD CONSTRAINT "forms_forms_versions_fields_choices_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."forms_forms_versions_fields"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "forms_forms_versions_fields_choices_locales" ADD CONSTRAINT "forms_forms_versions_fields_choices_locales_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."forms_forms_versions_fields_choices"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "forms_forms_versions_fields_locales" ADD CONSTRAINT "forms_forms_versions_fields_locales_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."forms_forms_versions_fields"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "forms_forms_versions_locales" ADD CONSTRAINT "forms_forms_versions_locales_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."forms_forms_versions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "forms_contracts_form_published_idx" ON "forms_contracts" USING btree ("form_id","published_at");--> statement-breakpoint
CREATE INDEX "forms_submissions_form_created_idx" ON "forms_submissions" USING btree ("form_id","created_at");--> statement-breakpoint
CREATE INDEX "forms_submissions_contact_idx" ON "forms_submissions" USING btree ("contact_id");--> statement-breakpoint
CREATE INDEX "forms_forms_status_idx" ON "forms_forms" USING btree ("status");--> statement-breakpoint
CREATE INDEX "forms_forms_updated_at_idx" ON "forms_forms" USING btree ("updated_at");--> statement-breakpoint
CREATE UNIQUE INDEX "forms_forms_published_version_unique" ON "forms_forms" USING btree ("published_version_id") WHERE "forms_forms"."published_version_id" is not null;--> statement-breakpoint
CREATE INDEX "forms_forms_fields_parent_idx" ON "forms_forms_fields" USING btree ("parent_id","position");--> statement-breakpoint
CREATE INDEX "forms_forms_fields_choices_parent_idx" ON "forms_forms_fields_choices" USING btree ("parent_id","position");--> statement-breakpoint
CREATE UNIQUE INDEX "forms_forms_fields_choices_locales_parent_locale_unique" ON "forms_forms_fields_choices_locales" USING btree ("parent_id","locale");--> statement-breakpoint
CREATE UNIQUE INDEX "forms_forms_fields_locales_parent_locale_unique" ON "forms_forms_fields_locales" USING btree ("parent_id","locale");--> statement-breakpoint
CREATE UNIQUE INDEX "forms_forms_locales_parent_locale_unique" ON "forms_forms_locales" USING btree ("parent_id","locale");--> statement-breakpoint
CREATE INDEX "forms_forms_versions_key_idx" ON "forms_forms_versions" USING btree ("key");--> statement-breakpoint
CREATE INDEX "forms_forms_versions_parent_idx" ON "forms_forms_versions" USING btree ("parent_id","version_created_at");--> statement-breakpoint
CREATE INDEX "forms_forms_versions_fields_parent_idx" ON "forms_forms_versions_fields" USING btree ("parent_id","position");--> statement-breakpoint
CREATE INDEX "forms_forms_versions_fields_choices_parent_idx" ON "forms_forms_versions_fields_choices" USING btree ("parent_id","position");--> statement-breakpoint
CREATE UNIQUE INDEX "forms_forms_versions_fields_choices_locales_parent_loc_765318cb" ON "forms_forms_versions_fields_choices_locales" USING btree ("parent_id","locale");--> statement-breakpoint
CREATE UNIQUE INDEX "forms_forms_versions_fields_locales_parent_locale_unique" ON "forms_forms_versions_fields_locales" USING btree ("parent_id","locale");--> statement-breakpoint
CREATE UNIQUE INDEX "forms_forms_versions_locales_parent_locale_unique" ON "forms_forms_versions_locales" USING btree ("parent_id","locale");