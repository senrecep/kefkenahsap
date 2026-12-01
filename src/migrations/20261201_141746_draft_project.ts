import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   ALTER TYPE "public"."enum_ai_runs_kind" ADD VALUE 'draftProject';
  ALTER TYPE "public"."enum_payload_jobs_log_task_slug" ADD VALUE 'draftProject';
  ALTER TYPE "public"."enum_payload_jobs_task_slug" ADD VALUE 'draftProject';
  ALTER TABLE "ai_runs" ADD COLUMN "output" jsonb;`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "ai_runs" ALTER COLUMN "kind" SET DATA TYPE text;
  DROP TYPE "public"."enum_ai_runs_kind";
  CREATE TYPE "public"."enum_ai_runs_kind" AS ENUM('wizardGuide');
  ALTER TABLE "ai_runs" ALTER COLUMN "kind" SET DATA TYPE "public"."enum_ai_runs_kind" USING "kind"::"public"."enum_ai_runs_kind";
  ALTER TABLE "payload_jobs_log" ALTER COLUMN "task_slug" SET DATA TYPE text;
  DROP TYPE "public"."enum_payload_jobs_log_task_slug";
  CREATE TYPE "public"."enum_payload_jobs_log_task_slug" AS ENUM('inline', 'purgeExpiredLeads', 'purgeTrash', 'tagImage', 'translateMedia', 'seoRename', 'wizardGuide');
  ALTER TABLE "payload_jobs_log" ALTER COLUMN "task_slug" SET DATA TYPE "public"."enum_payload_jobs_log_task_slug" USING "task_slug"::"public"."enum_payload_jobs_log_task_slug";
  ALTER TABLE "payload_jobs" ALTER COLUMN "task_slug" SET DATA TYPE text;
  DROP TYPE "public"."enum_payload_jobs_task_slug";
  CREATE TYPE "public"."enum_payload_jobs_task_slug" AS ENUM('inline', 'purgeExpiredLeads', 'purgeTrash', 'tagImage', 'translateMedia', 'seoRename', 'wizardGuide');
  ALTER TABLE "payload_jobs" ALTER COLUMN "task_slug" SET DATA TYPE "public"."enum_payload_jobs_task_slug" USING "task_slug"::"public"."enum_payload_jobs_task_slug";
  ALTER TABLE "ai_runs" DROP COLUMN "output";`)
}
