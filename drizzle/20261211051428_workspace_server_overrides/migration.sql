ALTER TABLE "workspace_servers" ADD COLUMN "env_sealed" jsonb DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE "workspace_servers" ADD COLUMN "headers_sealed" jsonb DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE "workspace_servers" ADD COLUMN "args" jsonb;--> statement-breakpoint
ALTER TABLE "workspace_servers" ADD COLUMN "url" text;