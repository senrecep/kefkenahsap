import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

// #382 (decision 102): tags join auto-translation, so they get the provenance column the other collections have (#303).
// Tags have no versions table.
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "tags" ADD COLUMN "i18n_sync" jsonb;`)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "tags" DROP COLUMN "i18n_sync";`)
}
