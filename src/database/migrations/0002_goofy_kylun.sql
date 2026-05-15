CREATE TABLE "app_job_definitions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"app_version_id" uuid NOT NULL,
	"job_id" text NOT NULL,
	"name" text NOT NULL,
	"path" text NOT NULL,
	"method" text NOT NULL,
	"schedule_json" jsonb NOT NULL,
	"enabled" boolean NOT NULL,
	"timeout_ms" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "app_job_definitions" ADD CONSTRAINT "app_job_definitions_app_version_id_app_versions_id_fk" FOREIGN KEY ("app_version_id") REFERENCES "public"."app_versions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "app_job_definitions_app_version_id_job_id_unique_idx" ON "app_job_definitions" USING btree ("app_version_id","job_id");