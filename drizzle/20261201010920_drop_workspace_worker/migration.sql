ALTER TABLE "workspaces" DROP CONSTRAINT "workspaces_worker_id_workers_id_fkey";--> statement-breakpoint
DROP INDEX "idx_workspaces_worker_id";--> statement-breakpoint
ALTER TABLE "workspaces" DROP COLUMN "worker_id";