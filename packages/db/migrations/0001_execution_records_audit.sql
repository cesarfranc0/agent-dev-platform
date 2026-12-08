CREATE TABLE "audit_events" (
	"id" text PRIMARY KEY DEFAULT 'evt_' || replace(uuidv7()::text, '-', '') NOT NULL,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
	"actor_type" text NOT NULL,
	"actor_id" text NOT NULL,
	"action" text NOT NULL,
	"target_type" text NOT NULL,
	"target_id" text NOT NULL,
	"run_id" text,
	"request_id" text,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	CONSTRAINT "audit_events_actor_type_check" CHECK ("audit_events"."actor_type" in ('agent', 'human', 'system')),
	CONSTRAINT "audit_events_action_format_check" CHECK ("audit_events"."action" ~ '^[a-z_]+[.][a-z_]+$')
);
--> statement-breakpoint
CREATE TABLE "command_executions" (
	"id" text PRIMARY KEY DEFAULT 'cmd_' || replace(uuidv7()::text, '-', '') NOT NULL,
	"sandbox_session_id" text NOT NULL,
	"tool_call_id" text,
	"command_key" text NOT NULL,
	"argv" text[] NOT NULL,
	"exit_code" integer,
	"exit_signal" text,
	"timed_out" boolean DEFAULT false NOT NULL,
	"duration_ms" integer,
	"stdout_tail" text,
	"stderr_tail" text,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "commits" (
	"id" text PRIMARY KEY DEFAULT 'commit_' || replace(uuidv7()::text, '-', '') NOT NULL,
	"run_id" text NOT NULL,
	"sha" text NOT NULL,
	"parent_sha" text NOT NULL,
	"branch" text NOT NULL,
	"message" text NOT NULL,
	"files_changed" text[] NOT NULL,
	"tree_hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "commits_sha_unique" UNIQUE("sha")
);
--> statement-breakpoint
CREATE TABLE "pull_requests" (
	"id" text PRIMARY KEY DEFAULT 'pr_' || replace(uuidv7()::text, '-', '') NOT NULL,
	"run_id" text NOT NULL,
	"repository_id" text NOT NULL,
	"number" integer NOT NULL,
	"url" text NOT NULL,
	"head_sha" text NOT NULL,
	"draft" boolean NOT NULL,
	"state" text DEFAULT 'open' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pull_requests_run_id_unique" UNIQUE("run_id"),
	CONSTRAINT "pull_requests_repository_number_unique" UNIQUE("repository_id","number"),
	CONSTRAINT "pull_requests_state_check" CHECK ("pull_requests"."state" in ('open', 'closed', 'merged'))
);
--> statement-breakpoint
CREATE TABLE "run_plans" (
	"id" text PRIMARY KEY DEFAULT 'plan_' || replace(uuidv7()::text, '-', '') NOT NULL,
	"run_id" text NOT NULL,
	"version" integer NOT NULL,
	"summary" text NOT NULL,
	"root_cause_hypothesis" text NOT NULL,
	"files_to_change" text[] NOT NULL,
	"test_strategy" text NOT NULL,
	"reproduction" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "run_plans_run_version_unique" UNIQUE("run_id","version"),
	CONSTRAINT "run_plans_version_check" CHECK ("run_plans"."version" >= 1)
);
--> statement-breakpoint
CREATE TABLE "sandbox_sessions" (
	"id" text PRIMARY KEY DEFAULT 'sbx_' || replace(uuidv7()::text, '-', '') NOT NULL,
	"run_id" text NOT NULL,
	"provider" text NOT NULL,
	"container_ref" text,
	"image_digest" text,
	"status" text DEFAULT 'creating' NOT NULL,
	"limits" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"destroyed_at" timestamp with time zone,
	"destroy_reason" text,
	CONSTRAINT "sandbox_sessions_provider_check" CHECK ("sandbox_sessions"."provider" in ('docker', 'fake')),
	CONSTRAINT "sandbox_sessions_status_check" CHECK ("sandbox_sessions"."status" in ('creating', 'ready', 'destroyed', 'failed'))
);
--> statement-breakpoint
CREATE TABLE "tool_calls" (
	"id" text PRIMARY KEY DEFAULT 'call_' || replace(uuidv7()::text, '-', '') NOT NULL,
	"request_id" text NOT NULL,
	"agent_id" text NOT NULL,
	"run_id" text,
	"tool_name" text NOT NULL,
	"tool_version" text NOT NULL,
	"input" jsonb NOT NULL,
	"status" text NOT NULL,
	"error_code" text,
	"result" jsonb,
	"duration_ms" integer NOT NULL,
	"idempotency_key" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tool_calls_status_check" CHECK ("tool_calls"."status" in ('ok', 'error')),
	CONSTRAINT "tool_calls_error_code_check" CHECK (("tool_calls"."status" = 'error') = ("tool_calls"."error_code" is not null)),
	CONSTRAINT "tool_calls_duration_check" CHECK ("tool_calls"."duration_ms" >= 0)
);
--> statement-breakpoint
CREATE TABLE "verification_runs" (
	"id" text PRIMARY KEY DEFAULT 'vr_' || replace(uuidv7()::text, '-', '') NOT NULL,
	"run_id" text NOT NULL,
	"tool_call_id" text,
	"kind" text NOT NULL,
	"status" text NOT NULL,
	"workspace_tree_hash" text NOT NULL,
	"summary" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "verification_runs_kind_check" CHECK ("verification_runs"."kind" in ('tests', 'lint', 'typecheck', 'full', 'fail_to_pass')),
	CONSTRAINT "verification_runs_status_check" CHECK ("verification_runs"."status" in ('passed', 'failed', 'error'))
);
--> statement-breakpoint
ALTER TABLE "audit_events" ADD CONSTRAINT "audit_events_run_id_agent_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."agent_runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "command_executions" ADD CONSTRAINT "command_executions_sandbox_session_id_sandbox_sessions_id_fk" FOREIGN KEY ("sandbox_session_id") REFERENCES "public"."sandbox_sessions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "command_executions" ADD CONSTRAINT "command_executions_tool_call_id_tool_calls_id_fk" FOREIGN KEY ("tool_call_id") REFERENCES "public"."tool_calls"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commits" ADD CONSTRAINT "commits_run_id_agent_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."agent_runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pull_requests" ADD CONSTRAINT "pull_requests_run_id_agent_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."agent_runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pull_requests" ADD CONSTRAINT "pull_requests_repository_id_repositories_id_fk" FOREIGN KEY ("repository_id") REFERENCES "public"."repositories"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "run_plans" ADD CONSTRAINT "run_plans_run_id_agent_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."agent_runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sandbox_sessions" ADD CONSTRAINT "sandbox_sessions_run_id_agent_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."agent_runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tool_calls" ADD CONSTRAINT "tool_calls_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tool_calls" ADD CONSTRAINT "tool_calls_run_id_agent_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."agent_runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "verification_runs" ADD CONSTRAINT "verification_runs_run_id_agent_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."agent_runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "verification_runs" ADD CONSTRAINT "verification_runs_tool_call_id_tool_calls_id_fk" FOREIGN KEY ("tool_call_id") REFERENCES "public"."tool_calls"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "audit_events_target" ON "audit_events" USING btree ("target_type","target_id");--> statement-breakpoint
CREATE INDEX "audit_events_run" ON "audit_events" USING btree ("run_id");--> statement-breakpoint
CREATE INDEX "command_executions_sandbox" ON "command_executions" USING btree ("sandbox_session_id");--> statement-breakpoint
CREATE UNIQUE INDEX "sandbox_sessions_one_live_per_run" ON "sandbox_sessions" USING btree ("run_id") WHERE "sandbox_sessions"."status" in ('creating', 'ready');--> statement-breakpoint
CREATE UNIQUE INDEX "tool_calls_idempotency_unique" ON "tool_calls" USING btree ("agent_id","tool_name","idempotency_key") WHERE "tool_calls"."idempotency_key" is not null and "tool_calls"."status" = 'ok';--> statement-breakpoint
CREATE INDEX "tool_calls_run_timeline" ON "tool_calls" USING btree ("run_id","created_at");--> statement-breakpoint
CREATE INDEX "verification_runs_run" ON "verification_runs" USING btree ("run_id","created_at");