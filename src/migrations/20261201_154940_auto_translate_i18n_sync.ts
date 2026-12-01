import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   ALTER TYPE "public"."enum_payload_jobs_log_task_slug" ADD VALUE 'translateDoc' BEFORE 'seoRename';
  ALTER TYPE "public"."enum_payload_jobs_task_slug" ADD VALUE 'translateDoc' BEFORE 'seoRename';
  ALTER TABLE "categories" ADD COLUMN "i18n_sync" jsonb;
  ALTER TABLE "_categories_v" ADD COLUMN "version_i18n_sync" jsonb;
  ALTER TABLE "projects" ADD COLUMN "i18n_sync" jsonb;
  ALTER TABLE "_projects_v" ADD COLUMN "version_i18n_sync" jsonb;
  ALTER TABLE "pages" ADD COLUMN "i18n_sync" jsonb;
  ALTER TABLE "_pages_v" ADD COLUMN "version_i18n_sync" jsonb;
  ALTER TABLE "guides" ADD COLUMN "i18n_sync" jsonb;
  ALTER TABLE "_guides_v" ADD COLUMN "version_i18n_sync" jsonb;
  ALTER TABLE "regions" ADD COLUMN "i18n_sync" jsonb;
  ALTER TABLE "_regions_v" ADD COLUMN "version_i18n_sync" jsonb;`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "payload_jobs_log" ALTER COLUMN "task_slug" SET DATA TYPE text;
  DROP TYPE "public"."enum_payload_jobs_log_task_slug";
  CREATE TYPE "public"."enum_payload_jobs_log_task_slug" AS ENUM('inline', 'purgeExpiredLeads', 'purgeTrash', 'tagImage', 'translateMedia', 'seoRename', 'wizardGuide', 'draftProject', 'draftCategory');
  ALTER TABLE "payload_jobs_log" ALTER COLUMN "task_slug" SET DATA TYPE "public"."enum_payload_jobs_log_task_slug" USING "task_slug"::"public"."enum_payload_jobs_log_task_slug";
  ALTER TABLE "payload_jobs" ALTER COLUMN "task_slug" SET DATA TYPE text;
  DROP TYPE "public"."enum_payload_jobs_task_slug";
  CREATE TYPE "public"."enum_payload_jobs_task_slug" AS ENUM('inline', 'purgeExpiredLeads', 'purgeTrash', 'tagImage', 'translateMedia', 'seoRename', 'wizardGuide', 'draftProject', 'draftCategory');
  ALTER TABLE "payload_jobs" ALTER COLUMN "task_slug" SET DATA TYPE "public"."enum_payload_jobs_task_slug" USING "task_slug"::"public"."enum_payload_jobs_task_slug";
  ALTER TABLE "categories" DROP COLUMN "i18n_sync";
  ALTER TABLE "_categories_v" DROP COLUMN "version_i18n_sync";
  ALTER TABLE "projects" DROP COLUMN "i18n_sync";
  ALTER TABLE "_projects_v" DROP COLUMN "version_i18n_sync";
  ALTER TABLE "pages" DROP COLUMN "i18n_sync";
  ALTER TABLE "_pages_v" DROP COLUMN "version_i18n_sync";
  ALTER TABLE "guides" DROP COLUMN "i18n_sync";
  ALTER TABLE "_guides_v" DROP COLUMN "version_i18n_sync";
  ALTER TABLE "regions" DROP COLUMN "i18n_sync";
  ALTER TABLE "_regions_v" DROP COLUMN "version_i18n_sync";`)
}
