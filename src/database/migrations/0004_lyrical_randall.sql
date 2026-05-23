CREATE TABLE "app_settings_schemas" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"app_version_id" uuid NOT NULL,
	"schema_url" text NOT NULL,
	"schema_json" jsonb NOT NULL,
	"schema_hash" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "app_settings_schemas" ADD CONSTRAINT "app_settings_schemas_app_version_id_app_versions_id_fk" FOREIGN KEY ("app_version_id") REFERENCES "public"."app_versions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "app_settings_schemas_app_version_id_unique_idx" ON "app_settings_schemas" USING btree ("app_version_id");