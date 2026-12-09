ALTER TABLE "space_runners" RENAME TO "workspace_runners";--> statement-breakpoint
ALTER TABLE "space_servers" RENAME TO "workspace_servers";--> statement-breakpoint
ALTER TABLE "space_workers" RENAME TO "workspace_workers";--> statement-breakpoint
ALTER TABLE "spaces" RENAME TO "workspaces";--> statement-breakpoint
DROP TABLE "space_models";--> statement-breakpoint
ALTER TABLE "workspace_runners" RENAME COLUMN "space_id" TO "workspace_id";--> statement-breakpoint
ALTER TABLE "workspace_servers" RENAME COLUMN "space_id" TO "workspace_id";--> statement-breakpoint
ALTER TABLE "workspace_workers" RENAME COLUMN "space_id" TO "workspace_id";--> statement-breakpoint
ALTER TABLE "tasks" RENAME COLUMN "space_id" TO "workspace_id";--> statement-breakpoint
ALTER TABLE "workers" RENAME COLUMN "spaces" TO "workspaces";--> statement-breakpoint
ALTER TABLE "workspace_runners" RENAME CONSTRAINT "ck_space_runners_harness" TO "ck_workspace_runners_harness";--> statement-breakpoint
ALTER TABLE "workspaces" RENAME CONSTRAINT "ck_spaces_slug" TO "ck_workspaces_slug";--> statement-breakpoint
ALTER INDEX "uq_space_runners_space_id_name" RENAME TO "uq_workspace_runners_workspace_id_name";--> statement-breakpoint
ALTER INDEX "uq_space_runners_space_id_default" RENAME TO "uq_workspace_runners_workspace_id_default";--> statement-breakpoint
ALTER INDEX "idx_space_runners_worker_id" RENAME TO "idx_workspace_runners_worker_id";--> statement-breakpoint
ALTER INDEX "idx_space_runners_machine_id" RENAME TO "idx_workspace_runners_machine_id";--> statement-breakpoint
ALTER INDEX "idx_space_servers_server_id" RENAME TO "idx_workspace_servers_server_id";--> statement-breakpoint
ALTER INDEX "idx_space_workers_worker_id" RENAME TO "idx_workspace_workers_worker_id";--> statement-breakpoint
ALTER INDEX "uq_spaces_slug" RENAME TO "uq_workspaces_slug";--> statement-breakpoint
ALTER INDEX "idx_tasks_space_id_status" RENAME TO "idx_tasks_workspace_id_status";--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "system_prompt" text;--> statement-breakpoint
ALTER TABLE "workspaces" DROP COLUMN "system_prompt";