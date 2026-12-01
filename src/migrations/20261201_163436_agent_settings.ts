import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

// #306: aiSettings.agentMonthlyCapUsd (decision 89). The agent's model chain (aiSettings.agent) is a hasMany text and
// lives in the existing ai_settings_texts table: no schema change. Additive only.
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
  ALTER TABLE "ai_settings" ADD COLUMN "agent_monthly_cap_usd" numeric DEFAULT 10;`)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
  ALTER TABLE "ai_settings" DROP COLUMN "agent_monthly_cap_usd";`)
}
