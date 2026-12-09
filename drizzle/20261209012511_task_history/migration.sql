DROP INDEX "idx_runs_task_id";--> statement-breakpoint
ALTER TABLE "runs" ADD COLUMN "handed_seq" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "task_messages" ADD COLUMN "run_id" uuid;--> statement-breakpoint
CREATE INDEX "idx_runs_task_id_started_at_id" ON "runs" ("task_id","started_at","id");--> statement-breakpoint
CREATE INDEX "idx_task_messages_run_id" ON "task_messages" ("run_id");--> statement-breakpoint
ALTER TABLE "task_messages" ADD CONSTRAINT "task_messages_run_id_runs_id_fkey" FOREIGN KEY ("run_id") REFERENCES "runs"("id") ON DELETE SET NULL;