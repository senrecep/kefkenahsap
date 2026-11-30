import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   CREATE TYPE "public"."enum_ai_runs_kind" AS ENUM('wizardGuide');
  CREATE TYPE "public"."enum_ai_runs_status" AS ENUM('queued', 'running', 'ready', 'failed');
  ALTER TYPE "public"."enum_payload_jobs_log_task_slug" ADD VALUE 'wizardGuide';
  ALTER TYPE "public"."enum_payload_jobs_task_slug" ADD VALUE 'wizardGuide';
  CREATE TABLE "ai_runs" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"kind" "enum_ai_runs_kind" NOT NULL,
  	"status" "enum_ai_runs_status" DEFAULT 'queued' NOT NULL,
  	"input" jsonb,
  	"result_ref" varchar,
  	"error" varchar,
  	"user_id" integer,
  	"cost_usd" numeric,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );
  
  ALTER TABLE "payload_locked_documents_rels" ADD COLUMN "ai_runs_id" integer;
  ALTER TABLE "ai_runs" ADD CONSTRAINT "ai_runs_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
  CREATE INDEX "ai_runs_kind_idx" ON "ai_runs" USING btree ("kind");
  CREATE INDEX "ai_runs_status_idx" ON "ai_runs" USING btree ("status");
  CREATE INDEX "ai_runs_user_idx" ON "ai_runs" USING btree ("user_id");
  CREATE INDEX "ai_runs_updated_at_idx" ON "ai_runs" USING btree ("updated_at");
  CREATE INDEX "ai_runs_created_at_idx" ON "ai_runs" USING btree ("created_at");
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_ai_runs_fk" FOREIGN KEY ("ai_runs_id") REFERENCES "public"."ai_runs"("id") ON DELETE cascade ON UPDATE no action;
  CREATE INDEX "payload_locked_documents_rels_ai_runs_id_idx" ON "payload_locked_documents_rels" USING btree ("ai_runs_id");`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "ai_runs" DISABLE ROW LEVEL SECURITY;
  DROP TABLE "ai_runs" CASCADE;
  ALTER TABLE "payload_locked_documents_rels" DROP CONSTRAINT IF EXISTS "payload_locked_documents_rels_ai_runs_fk";
  
  ALTER TABLE "payload_jobs_log" ALTER COLUMN "task_slug" SET DATA TYPE text;
  DROP TYPE "public"."enum_payload_jobs_log_task_slug";
  CREATE TYPE "public"."enum_payload_jobs_log_task_slug" AS ENUM('inline', 'purgeExpiredLeads', 'tagImage', 'translateMedia', 'seoRename');
  ALTER TABLE "payload_jobs_log" ALTER COLUMN "task_slug" SET DATA TYPE "public"."enum_payload_jobs_log_task_slug" USING "task_slug"::"public"."enum_payload_jobs_log_task_slug";
  ALTER TABLE "payload_jobs" ALTER COLUMN "task_slug" SET DATA TYPE text;
  DROP TYPE "public"."enum_payload_jobs_task_slug";
  CREATE TYPE "public"."enum_payload_jobs_task_slug" AS ENUM('inline', 'purgeExpiredLeads', 'tagImage', 'translateMedia', 'seoRename');
  ALTER TABLE "payload_jobs" ALTER COLUMN "task_slug" SET DATA TYPE "public"."enum_payload_jobs_task_slug" USING "task_slug"::"public"."enum_payload_jobs_task_slug";
  DROP INDEX IF EXISTS "payload_locked_documents_rels_ai_runs_id_idx";
  ALTER TABLE "payload_locked_documents_rels" DROP COLUMN "ai_runs_id";
  DROP TYPE "public"."enum_ai_runs_kind";
  DROP TYPE "public"."enum_ai_runs_status";`)
}
