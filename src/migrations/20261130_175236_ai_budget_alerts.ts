import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "ai_settings" ALTER COLUMN "monthly_budget_usd" SET DEFAULT 25;
  ALTER TABLE "ai_settings" ADD COLUMN "alerts_sent" jsonb;`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "ai_settings" ALTER COLUMN "monthly_budget_usd" SET DEFAULT 10;
  ALTER TABLE "ai_settings" DROP COLUMN "alerts_sent";`)
}
