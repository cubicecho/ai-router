CREATE TABLE "usage" (
	"day" date NOT NULL,
	"provider_id" uuid NOT NULL,
	"model" text NOT NULL,
	"workspace_id" uuid,
	"requests" integer DEFAULT 0 NOT NULL,
	"input_tokens" bigint DEFAULT 0 NOT NULL,
	"output_tokens" bigint DEFAULT 0 NOT NULL,
	CONSTRAINT "uq_usage_provider_id_model_day_workspace_id" UNIQUE NULLS NOT DISTINCT("provider_id","model","day","workspace_id")
);
--> statement-breakpoint
CREATE INDEX "idx_usage_workspace_id" ON "usage" ("workspace_id");--> statement-breakpoint
CREATE INDEX "idx_usage_day" ON "usage" ("day");--> statement-breakpoint
ALTER TABLE "usage" ADD CONSTRAINT "usage_provider_id_providers_id_fkey" FOREIGN KEY ("provider_id") REFERENCES "providers"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "usage" ADD CONSTRAINT "usage_workspace_id_workspaces_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE;