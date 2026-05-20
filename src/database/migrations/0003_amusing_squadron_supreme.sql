CREATE TABLE "app_job_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"app_job_definition_id" uuid NOT NULL,
	"app_installation_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"run_key" text NOT NULL,
	"scheduled_for" timestamp with time zone,
	"status" text DEFAULT 'pending' NOT NULL,
	"request_id" text,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"remote_status" integer,
	"result_json" jsonb,
	"error_json" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "app_job_runs" ADD CONSTRAINT "app_job_runs_app_job_definition_id_app_job_definitions_id_fk" FOREIGN KEY ("app_job_definition_id") REFERENCES "public"."app_job_definitions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app_job_runs" ADD CONSTRAINT "app_job_runs_app_installation_id_app_installations_id_fk" FOREIGN KEY ("app_installation_id") REFERENCES "public"."app_installations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app_job_runs" ADD CONSTRAINT "app_job_runs_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "app_job_runs_definition_installation_run_key_unique_idx" ON "app_job_runs" USING btree ("app_job_definition_id","app_installation_id","run_key");