ALTER TABLE "tasks" ADD COLUMN "labels" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "author_association" text NOT NULL;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "author_login" text NOT NULL;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "issue_url" text NOT NULL;