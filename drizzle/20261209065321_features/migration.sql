ALTER TABLE "settings" ADD COLUMN "models_enabled" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "settings" ADD COLUMN "tools_enabled" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "settings" ADD COLUMN "agents_enabled" boolean DEFAULT true NOT NULL;