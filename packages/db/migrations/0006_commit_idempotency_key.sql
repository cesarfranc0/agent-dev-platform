ALTER TABLE "commits" ADD COLUMN "idempotency_key" text NOT NULL;--> statement-breakpoint
ALTER TABLE "commits" ADD CONSTRAINT "commits_run_idempotency_key_unique" UNIQUE("run_id","idempotency_key");