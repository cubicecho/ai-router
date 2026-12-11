ALTER TABLE "providers" ADD COLUMN "headers_sealed" jsonb DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE "providers" ADD COLUMN "enabled" boolean DEFAULT true NOT NULL;