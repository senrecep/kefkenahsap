import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   CREATE TYPE "public"."enum_agent_actions_status" AS ENUM('pending', 'executed', 'rejected', 'failed', 'expired');
  CREATE TABLE "agent_actions" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"status" "enum_agent_actions_status" DEFAULT 'pending' NOT NULL,
  	"tool" varchar NOT NULL,
  	"args" jsonb NOT NULL,
  	"preview" jsonb,
  	"user_id" integer,
  	"conversation_id" varchar,
  	"expires_at" timestamp(3) with time zone NOT NULL,
  	"args_hash" varchar NOT NULL,
  	"result" jsonb,
  	"usage_id" integer,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );
  
  ALTER TABLE "payload_locked_documents_rels" ADD COLUMN "agent_actions_id" integer;
  ALTER TABLE "agent_actions" ADD CONSTRAINT "agent_actions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "agent_actions" ADD CONSTRAINT "agent_actions_usage_id_ai_usage_id_fk" FOREIGN KEY ("usage_id") REFERENCES "public"."ai_usage"("id") ON DELETE set null ON UPDATE no action;
  CREATE INDEX "agent_actions_status_idx" ON "agent_actions" USING btree ("status");
  CREATE INDEX "agent_actions_user_idx" ON "agent_actions" USING btree ("user_id");
  CREATE INDEX "agent_actions_conversation_id_idx" ON "agent_actions" USING btree ("conversation_id");
  CREATE INDEX "agent_actions_usage_idx" ON "agent_actions" USING btree ("usage_id");
  CREATE INDEX "agent_actions_updated_at_idx" ON "agent_actions" USING btree ("updated_at");
  CREATE INDEX "agent_actions_created_at_idx" ON "agent_actions" USING btree ("created_at");
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_agent_actions_fk" FOREIGN KEY ("agent_actions_id") REFERENCES "public"."agent_actions"("id") ON DELETE cascade ON UPDATE no action;
  CREATE INDEX "payload_locked_documents_rels_agent_actions_id_idx" ON "payload_locked_documents_rels" USING btree ("agent_actions_id");`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  // FK, index and column on payload_locked_documents_rels go before the table (DROP TABLE CASCADE would drop the FK first).
  await db.execute(sql`
   ALTER TABLE "payload_locked_documents_rels" DROP CONSTRAINT "payload_locked_documents_rels_agent_actions_fk";
  DROP INDEX "payload_locked_documents_rels_agent_actions_id_idx";
  ALTER TABLE "payload_locked_documents_rels" DROP COLUMN "agent_actions_id";
  ALTER TABLE "agent_actions" DISABLE ROW LEVEL SECURITY;
  DROP TABLE "agent_actions" CASCADE;
  DROP TYPE "public"."enum_agent_actions_status";`)
}
