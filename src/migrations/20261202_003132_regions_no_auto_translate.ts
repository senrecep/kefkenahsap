import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

// #379 (decision 103): regions leave auto-translation, so their provenance column (added by #303) goes. The other four
// collections keep theirs.
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
  ALTER TABLE "regions" DROP COLUMN "i18n_sync";
  ALTER TABLE "_regions_v" DROP COLUMN "version_i18n_sync";`)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
  ALTER TABLE "regions" ADD COLUMN "i18n_sync" jsonb;
  ALTER TABLE "_regions_v" ADD COLUMN "version_i18n_sync" jsonb;`)
}
