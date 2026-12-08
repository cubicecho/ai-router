CREATE TABLE "machines" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "providers" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"name" text NOT NULL,
	"base_url" text NOT NULL,
	"api_key_sealed" text,
	"has_api_key" boolean GENERATED ALWAYS AS (api_key_sealed is not null) STORED NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "run_events" (
	"run_id" uuid,
	"seq" integer,
	"kind" text NOT NULL,
	"data" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "run_events_pkey" PRIMARY KEY("run_id","seq")
);
--> statement-breakpoint
CREATE TABLE "runs" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"task_id" uuid NOT NULL,
	"worker_id" uuid,
	"worker_name" text NOT NULL,
	"harness" text NOT NULL,
	"model" text NOT NULL,
	"status" text DEFAULT 'running' NOT NULL,
	"error" text,
	"usage" jsonb,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ended_at" timestamp with time zone,
	CONSTRAINT "ck_runs_status" CHECK ("status" in ('running', 'completed', 'needs_you', 'failed', 'cancelled')),
	CONSTRAINT "ck_runs_harness" CHECK ("harness" in ('agent-core', 'claude'))
);
--> statement-breakpoint
CREATE TABLE "servers" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"name" text NOT NULL,
	"kind" text NOT NULL,
	"url" text,
	"command" text,
	"args" jsonb DEFAULT '[]' NOT NULL,
	"env_sealed" jsonb DEFAULT '{}' NOT NULL,
	"headers_sealed" jsonb DEFAULT '{}' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ck_servers_kind" CHECK ("kind" in ('url', 'command')),
	CONSTRAINT "ck_servers_reach" CHECK (("kind" = 'url' and "url" is not null) or ("kind" = 'command' and "command" is not null))
);
--> statement-breakpoint
CREATE TABLE "settings" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"singleton" boolean DEFAULT true NOT NULL,
	"sealing_key" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ck_settings_singleton" CHECK ("singleton")
);
--> statement-breakpoint
CREATE TABLE "space_models" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"space_id" uuid NOT NULL,
	"provider_id" uuid NOT NULL,
	"model" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "space_runners" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"space_id" uuid NOT NULL,
	"name" text NOT NULL,
	"harness" text NOT NULL,
	"model" text NOT NULL,
	"worker_id" uuid,
	"machine_id" uuid,
	"is_default" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ck_space_runners_harness" CHECK ("harness" in ('agent-core', 'claude'))
);
--> statement-breakpoint
CREATE TABLE "space_servers" (
	"space_id" uuid,
	"server_id" uuid,
	CONSTRAINT "space_servers_pkey" PRIMARY KEY("space_id","server_id")
);
--> statement-breakpoint
CREATE TABLE "space_workers" (
	"space_id" uuid,
	"worker_id" uuid,
	CONSTRAINT "space_workers_pkey" PRIMARY KEY("space_id","worker_id")
);
--> statement-breakpoint
CREATE TABLE "spaces" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"system_prompt" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ck_spaces_slug" CHECK ("slug" ~ '^[a-z0-9][a-z0-9-]*$')
);
--> statement-breakpoint
CREATE TABLE "task_messages" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"task_id" uuid NOT NULL,
	"seq" integer NOT NULL,
	"role" text NOT NULL,
	"content" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ck_task_messages_role" CHECK ("role" in ('system', 'user', 'assistant', 'tool')),
	CONSTRAINT "ck_task_messages_seq" CHECK ("seq" >= 1)
);
--> statement-breakpoint
CREATE TABLE "tasks" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"space_id" uuid NOT NULL,
	"title" text NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"runner_id" uuid,
	"harness_session" text,
	"retries" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ck_tasks_status" CHECK ("status" in ('queued', 'running', 'needs_you', 'idle', 'done', 'failed', 'cancelled')),
	CONSTRAINT "ck_tasks_retries" CHECK ("retries" >= 0)
);
--> statement-breakpoint
CREATE TABLE "workers" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"name" text NOT NULL,
	"machine_id" uuid NOT NULL,
	"version" text NOT NULL,
	"harnesses" jsonb DEFAULT '[]' NOT NULL,
	"spaces" jsonb,
	"max_concurrent_runs" integer NOT NULL,
	"last_seen_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ck_workers_max_concurrent_runs" CHECK ("max_concurrent_runs" >= 1)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "uq_machines_name" ON "machines" ("name");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_providers_name" ON "providers" ("name");--> statement-breakpoint
CREATE INDEX "idx_runs_task_id" ON "runs" ("task_id");--> statement-breakpoint
CREATE INDEX "idx_runs_worker_id" ON "runs" ("worker_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_servers_name" ON "servers" ("name");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_settings_singleton" ON "settings" ("singleton");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_space_models_space_id_provider_id_model" ON "space_models" ("space_id","provider_id","model");--> statement-breakpoint
CREATE INDEX "idx_space_models_provider_id" ON "space_models" ("provider_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_space_runners_space_id_name" ON "space_runners" ("space_id","name");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_space_runners_space_id_default" ON "space_runners" ("space_id") WHERE "is_default";--> statement-breakpoint
CREATE INDEX "idx_space_runners_worker_id" ON "space_runners" ("worker_id");--> statement-breakpoint
CREATE INDEX "idx_space_runners_machine_id" ON "space_runners" ("machine_id");--> statement-breakpoint
CREATE INDEX "idx_space_servers_server_id" ON "space_servers" ("server_id");--> statement-breakpoint
CREATE INDEX "idx_space_workers_worker_id" ON "space_workers" ("worker_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_spaces_slug" ON "spaces" ("slug");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_task_messages_task_id_seq" ON "task_messages" ("task_id","seq");--> statement-breakpoint
CREATE INDEX "idx_tasks_space_id_status" ON "tasks" ("space_id","status");--> statement-breakpoint
CREATE INDEX "idx_tasks_runner_id" ON "tasks" ("runner_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_workers_name" ON "workers" ("name");--> statement-breakpoint
CREATE INDEX "idx_workers_machine_id" ON "workers" ("machine_id");--> statement-breakpoint
ALTER TABLE "run_events" ADD CONSTRAINT "run_events_run_id_runs_id_fkey" FOREIGN KEY ("run_id") REFERENCES "runs"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "runs" ADD CONSTRAINT "runs_task_id_tasks_id_fkey" FOREIGN KEY ("task_id") REFERENCES "tasks"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "runs" ADD CONSTRAINT "runs_worker_id_workers_id_fkey" FOREIGN KEY ("worker_id") REFERENCES "workers"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "space_models" ADD CONSTRAINT "space_models_space_id_spaces_id_fkey" FOREIGN KEY ("space_id") REFERENCES "spaces"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "space_models" ADD CONSTRAINT "space_models_provider_id_providers_id_fkey" FOREIGN KEY ("provider_id") REFERENCES "providers"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "space_runners" ADD CONSTRAINT "space_runners_space_id_spaces_id_fkey" FOREIGN KEY ("space_id") REFERENCES "spaces"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "space_runners" ADD CONSTRAINT "space_runners_worker_id_workers_id_fkey" FOREIGN KEY ("worker_id") REFERENCES "workers"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "space_runners" ADD CONSTRAINT "space_runners_machine_id_machines_id_fkey" FOREIGN KEY ("machine_id") REFERENCES "machines"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "space_servers" ADD CONSTRAINT "space_servers_space_id_spaces_id_fkey" FOREIGN KEY ("space_id") REFERENCES "spaces"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "space_servers" ADD CONSTRAINT "space_servers_server_id_servers_id_fkey" FOREIGN KEY ("server_id") REFERENCES "servers"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "space_workers" ADD CONSTRAINT "space_workers_space_id_spaces_id_fkey" FOREIGN KEY ("space_id") REFERENCES "spaces"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "space_workers" ADD CONSTRAINT "space_workers_worker_id_workers_id_fkey" FOREIGN KEY ("worker_id") REFERENCES "workers"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "task_messages" ADD CONSTRAINT "task_messages_task_id_tasks_id_fkey" FOREIGN KEY ("task_id") REFERENCES "tasks"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_space_id_spaces_id_fkey" FOREIGN KEY ("space_id") REFERENCES "spaces"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_runner_id_space_runners_id_fkey" FOREIGN KEY ("runner_id") REFERENCES "space_runners"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "workers" ADD CONSTRAINT "workers_machine_id_machines_id_fkey" FOREIGN KEY ("machine_id") REFERENCES "machines"("id") ON DELETE CASCADE;