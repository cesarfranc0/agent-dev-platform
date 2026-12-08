CREATE TABLE "agent_credentials" (
	"id" text PRIMARY KEY DEFAULT 'cred_' || replace(uuidv7()::text, '-', '') NOT NULL,
	"agent_id" text NOT NULL,
	"key_prefix" text NOT NULL,
	"key_hash" text NOT NULL,
	"expires_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"last_used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "agent_credentials_key_prefix_unique" UNIQUE("key_prefix")
);
--> statement-breakpoint
CREATE TABLE "agent_grants" (
	"id" text PRIMARY KEY DEFAULT 'grant_' || replace(uuidv7()::text, '-', '') NOT NULL,
	"agent_id" text NOT NULL,
	"repository_id" text NOT NULL,
	"scopes" text[] NOT NULL,
	"granted_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "agent_grants_agent_repository_unique" UNIQUE("agent_id","repository_id"),
	CONSTRAINT "agent_grants_scopes_check" CHECK ("agent_grants"."scopes" <@ array['task:read', 'repo:read', 'run:manage', 'repo:write', 'verify:execute', 'pull_request:create']::text[])
);
--> statement-breakpoint
CREATE TABLE "agent_runs" (
	"id" text PRIMARY KEY DEFAULT 'run_' || replace(uuidv7()::text, '-', '') NOT NULL,
	"task_id" text NOT NULL,
	"agent_id" text NOT NULL,
	"state" text DEFAULT 'INVESTIGATING' NOT NULL,
	"base_sha" text,
	"branch_name" text,
	"failure_code" text,
	"usage" jsonb,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ended_at" timestamp with time zone,
	CONSTRAINT "agent_runs_state_check" CHECK ("agent_runs"."state" in ('INVESTIGATING', 'PLANNED', 'IMPLEMENTING', 'PR_OPENED', 'COMPLETED', 'ABANDONED', 'FAILED'))
);
--> statement-breakpoint
CREATE TABLE "agents" (
	"id" text PRIMARY KEY DEFAULT 'agent_' || replace(uuidv7()::text, '-', '') NOT NULL,
	"name" text NOT NULL,
	"kind" text NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "agents_name_unique" UNIQUE("name"),
	CONSTRAINT "agents_kind_check" CHECK ("agents"."kind" in ('external', 'reference', 'scripted')),
	CONSTRAINT "agents_status_check" CHECK ("agents"."status" in ('active', 'disabled'))
);
--> statement-breakpoint
CREATE TABLE "repositories" (
	"id" text PRIMARY KEY DEFAULT 'repo_' || replace(uuidv7()::text, '-', '') NOT NULL,
	"github_repo_id" bigint NOT NULL,
	"owner" text NOT NULL,
	"name" text NOT NULL,
	"default_branch" text NOT NULL,
	"ecosystem" text DEFAULT 'node-npm' NOT NULL,
	"commands" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "repositories_github_repo_id_unique" UNIQUE("github_repo_id"),
	CONSTRAINT "repositories_owner_name_unique" UNIQUE("owner","name"),
	CONSTRAINT "repositories_ecosystem_check" CHECK ("repositories"."ecosystem" in ('node-npm'))
);
--> statement-breakpoint
CREATE TABLE "tasks" (
	"id" text PRIMARY KEY DEFAULT 'task_' || replace(uuidv7()::text, '-', '') NOT NULL,
	"repository_id" text NOT NULL,
	"issue_number" integer NOT NULL,
	"issue_node_id" text NOT NULL,
	"title" text NOT NULL,
	"body_snapshot" text NOT NULL,
	"body_sha256" text NOT NULL,
	"snapshot_at" timestamp with time zone NOT NULL,
	"status" text DEFAULT 'OPEN' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tasks_repository_issue_unique" UNIQUE("repository_id","issue_number"),
	CONSTRAINT "tasks_status_check" CHECK ("tasks"."status" in ('OPEN', 'IN_PROGRESS', 'DONE', 'CLOSED'))
);
--> statement-breakpoint
ALTER TABLE "agent_credentials" ADD CONSTRAINT "agent_credentials_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_grants" ADD CONSTRAINT "agent_grants_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_grants" ADD CONSTRAINT "agent_grants_repository_id_repositories_id_fk" FOREIGN KEY ("repository_id") REFERENCES "public"."repositories"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_runs" ADD CONSTRAINT "agent_runs_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."tasks"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_runs" ADD CONSTRAINT "agent_runs_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_repository_id_repositories_id_fk" FOREIGN KEY ("repository_id") REFERENCES "public"."repositories"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "agent_runs_one_active_per_task" ON "agent_runs" USING btree ("task_id") WHERE "agent_runs"."state" in ('INVESTIGATING', 'PLANNED', 'IMPLEMENTING', 'PR_OPENED');