CREATE TABLE "pool_targets" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"pool_id" uuid NOT NULL,
	"provider_id" uuid NOT NULL,
	"model" text NOT NULL,
	"position" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "pools" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"name" text NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"strategy" text DEFAULT 'least_busy' NOT NULL,
	"affinity" text DEFAULT 'sticky' NOT NULL,
	"max_load_factor" double precision,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ck_pools_name" CHECK ("name" ~ '^[A-Za-z0-9][A-Za-z0-9_-]*$'),
	CONSTRAINT "ck_pools_strategy" CHECK ("strategy" in ('least_busy', 'round_robin', 'random')),
	CONSTRAINT "ck_pools_affinity" CHECK ("affinity" in ('sticky', 'none')),
	CONSTRAINT "ck_pools_max_load_factor" CHECK ("max_load_factor" >= 1)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "uq_pool_targets_pool_id_position" ON "pool_targets" ("pool_id","position");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_pool_targets_pool_id_provider_id_model" ON "pool_targets" ("pool_id","provider_id","model");--> statement-breakpoint
CREATE INDEX "idx_pool_targets_provider_id" ON "pool_targets" ("provider_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_pools_name" ON "pools" ("name");--> statement-breakpoint
ALTER TABLE "pool_targets" ADD CONSTRAINT "pool_targets_pool_id_pools_id_fkey" FOREIGN KEY ("pool_id") REFERENCES "pools"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "pool_targets" ADD CONSTRAINT "pool_targets_provider_id_providers_id_fkey" FOREIGN KEY ("provider_id") REFERENCES "providers"("id") ON DELETE CASCADE;