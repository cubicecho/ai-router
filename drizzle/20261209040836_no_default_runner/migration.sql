-- A task with no runner ran on its workspace's default (else its first) runner; with no default, it names that one.
UPDATE "tasks" AS t SET "runner_id" = (
  SELECT r."id" FROM "workspace_runners" r
  WHERE r."workspace_id" = t."workspace_id"
  ORDER BY r."is_default" DESC, r."created_at", r."id"
  LIMIT 1
) WHERE t."runner_id" IS NULL;--> statement-breakpoint
DROP INDEX "uq_workspace_runners_workspace_id_default";--> statement-breakpoint
ALTER TABLE "workspace_runners" DROP COLUMN "is_default";
