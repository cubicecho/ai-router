CREATE TABLE "workspace_workers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"workspace_id" uuid NOT NULL,
	"worker_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "uq_workspace_workers_workspace_id_worker_id" ON "workspace_workers" ("workspace_id","worker_id");--> statement-breakpoint
CREATE INDEX "idx_workspace_workers_worker_id" ON "workspace_workers" ("worker_id");--> statement-breakpoint
ALTER TABLE "workspace_workers" ADD CONSTRAINT "workspace_workers_workspace_id_workspaces_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "workspace_workers" ADD CONSTRAINT "workspace_workers_worker_id_workers_id_fkey" FOREIGN KEY ("worker_id") REFERENCES "workers"("id") ON DELETE RESTRICT;--> statement-breakpoint
-- Every workspace keeps the worker it named. One that named none still runs on local.
INSERT INTO "workspace_workers" ("workspace_id", "worker_id")
SELECT "id", "worker_id" FROM "workspaces" WHERE "worker_id" IS NOT NULL;
