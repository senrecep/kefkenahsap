import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   CREATE TYPE "public"."enum_ai_usage_state" AS ENUM('reserved', 'settled');
  CREATE TYPE "public"."enum_ai_usage_source" AS ENUM('button', 'wizard', 'agent', 'job');
  -- the default fills every existing row: older calls are already paid, so they read as settled
  ALTER TABLE "ai_usage" ADD COLUMN "state" "enum_ai_usage_state" DEFAULT 'settled';
  ALTER TABLE "ai_usage" ADD COLUMN "user_id" integer;
  ALTER TABLE "ai_usage" ADD COLUMN "source" "enum_ai_usage_source";
  ALTER TABLE "ai_usage" ADD COLUMN "conversation_id" varchar;
  ALTER TABLE "ai_usage" ADD CONSTRAINT "ai_usage_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
  CREATE INDEX "ai_usage_user_idx" ON "ai_usage" USING btree ("user_id");`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "ai_usage" DROP CONSTRAINT "ai_usage_user_id_users_id_fk";
  
  DROP INDEX "ai_usage_user_idx";
  ALTER TABLE "ai_usage" DROP COLUMN "state";
  ALTER TABLE "ai_usage" DROP COLUMN "user_id";
  ALTER TABLE "ai_usage" DROP COLUMN "source";
  ALTER TABLE "ai_usage" DROP COLUMN "conversation_id";
  DROP TYPE "public"."enum_ai_usage_state";
  DROP TYPE "public"."enum_ai_usage_source";`)
}
