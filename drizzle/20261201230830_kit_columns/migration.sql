-- The two singletons had a fixed text id. Their check and default go first, since neither holds for a uuid, and the row
-- keeps everything but that id. By hand: the generated cast refuses a database that has a row.
ALTER TABLE "run_events" DROP CONSTRAINT "pk_run_events";--> statement-breakpoint
ALTER TABLE "oidc_settings" ADD COLUMN "singleton" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "run_events" ADD COLUMN "id" uuid DEFAULT uuidv7();--> statement-breakpoint
ALTER TABLE "settings" ADD COLUMN "singleton" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "run_events" ADD PRIMARY KEY ("id");--> statement-breakpoint
ALTER TABLE "accounts" ALTER COLUMN "id" SET DEFAULT uuidv7();--> statement-breakpoint
ALTER TABLE "oidc_settings" DROP CONSTRAINT "ck_oidc_settings_singleton";--> statement-breakpoint
ALTER TABLE "oidc_settings" ALTER COLUMN "id" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "oidc_settings" ALTER COLUMN "id" SET DATA TYPE uuid USING uuidv7();--> statement-breakpoint
ALTER TABLE "oidc_settings" ALTER COLUMN "id" SET DEFAULT uuidv7();--> statement-breakpoint
ALTER TABLE "sessions" ALTER COLUMN "id" SET DEFAULT uuidv7();--> statement-breakpoint
ALTER TABLE "users" ALTER COLUMN "id" SET DEFAULT uuidv7();--> statement-breakpoint
ALTER TABLE "verifications" ALTER COLUMN "id" SET DEFAULT uuidv7();--> statement-breakpoint
ALTER TABLE "workspace_keys" ALTER COLUMN "id" SET DEFAULT uuidv7();--> statement-breakpoint
ALTER TABLE "workspaces" ALTER COLUMN "id" SET DEFAULT uuidv7();--> statement-breakpoint
ALTER TABLE "pool_targets" ALTER COLUMN "id" SET DEFAULT uuidv7();--> statement-breakpoint
ALTER TABLE "pools" ALTER COLUMN "id" SET DEFAULT uuidv7();--> statement-breakpoint
ALTER TABLE "providers" ALTER COLUMN "id" SET DEFAULT uuidv7();--> statement-breakpoint
ALTER TABLE "usage_counts" ALTER COLUMN "id" SET DEFAULT uuidv7();--> statement-breakpoint
ALTER TABLE "activity" ALTER COLUMN "id" SET DEFAULT uuidv7();--> statement-breakpoint
ALTER TABLE "registries" ALTER COLUMN "id" SET DEFAULT uuidv7();--> statement-breakpoint
ALTER TABLE "server_secrets" ALTER COLUMN "id" SET DEFAULT uuidv7();--> statement-breakpoint
ALTER TABLE "servers" ALTER COLUMN "id" SET DEFAULT uuidv7();--> statement-breakpoint
ALTER TABLE "workspace_servers" ALTER COLUMN "id" SET DEFAULT uuidv7();--> statement-breakpoint
ALTER TABLE "agent_revisions" ALTER COLUMN "id" SET DEFAULT uuidv7();--> statement-breakpoint
ALTER TABLE "agents" ALTER COLUMN "id" SET DEFAULT uuidv7();--> statement-breakpoint
ALTER TABLE "workspace_agents" ALTER COLUMN "id" SET DEFAULT uuidv7();--> statement-breakpoint
ALTER TABLE "runs" ALTER COLUMN "id" SET DEFAULT uuidv7();--> statement-breakpoint
ALTER TABLE "conversations" ALTER COLUMN "id" SET DEFAULT uuidv7();--> statement-breakpoint
ALTER TABLE "settings" DROP CONSTRAINT "ck_settings_singleton";--> statement-breakpoint
ALTER TABLE "settings" ALTER COLUMN "id" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "settings" ALTER COLUMN "id" SET DATA TYPE uuid USING uuidv7();--> statement-breakpoint
ALTER TABLE "settings" ALTER COLUMN "id" SET DEFAULT uuidv7();--> statement-breakpoint
ALTER TABLE "model_prices" ALTER COLUMN "id" SET DEFAULT uuidv7();--> statement-breakpoint
ALTER TABLE "workspace_agent_disabled_servers" ALTER COLUMN "id" SET DEFAULT uuidv7();--> statement-breakpoint
ALTER TABLE "workspace_agent_disabled_tools" ALTER COLUMN "id" SET DEFAULT uuidv7();--> statement-breakpoint
ALTER TABLE "workers" ALTER COLUMN "id" SET DEFAULT uuidv7();--> statement-breakpoint
ALTER TABLE "workspace_workers" ALTER COLUMN "id" SET DEFAULT uuidv7();--> statement-breakpoint
CREATE INDEX "idx_activity_agent_id" ON "activity" ("agent_id");--> statement-breakpoint
CREATE INDEX "idx_agents_live_revision_id" ON "agents" ("live_revision_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_oidc_settings_singleton" ON "oidc_settings" ("singleton");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_run_events_run_id_seq" ON "run_events" ("run_id","seq");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_settings_singleton" ON "settings" ("singleton");--> statement-breakpoint
CREATE INDEX "idx_usage_counts_agent_id" ON "usage_counts" ("agent_id");--> statement-breakpoint
ALTER TABLE "oidc_settings" ADD CONSTRAINT "ck_oidc_settings_singleton" CHECK ("singleton");--> statement-breakpoint
ALTER TABLE "settings" ADD CONSTRAINT "ck_settings_singleton" CHECK ("singleton");