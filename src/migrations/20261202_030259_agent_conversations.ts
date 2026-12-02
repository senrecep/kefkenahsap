import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   CREATE TABLE "agent_conversations" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"user_id" integer,
  	"conversation_id" varchar NOT NULL,
  	"title" varchar NOT NULL,
  	"messages" jsonb NOT NULL,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );
  
  ALTER TABLE "payload_locked_documents_rels" ADD COLUMN "agent_conversations_id" integer;
  ALTER TABLE "agent_conversations" ADD CONSTRAINT "agent_conversations_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
  CREATE INDEX "agent_conversations_user_idx" ON "agent_conversations" USING btree ("user_id");
  CREATE INDEX "agent_conversations_conversation_id_idx" ON "agent_conversations" USING btree ("conversation_id");
  CREATE INDEX "agent_conversations_updated_at_idx" ON "agent_conversations" USING btree ("updated_at");
  CREATE INDEX "agent_conversations_created_at_idx" ON "agent_conversations" USING btree ("created_at");
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_agent_conversations_fk" FOREIGN KEY ("agent_conversations_id") REFERENCES "public"."agent_conversations"("id") ON DELETE cascade ON UPDATE no action;
  CREATE INDEX "payload_locked_documents_rels_agent_conversations_id_idx" ON "payload_locked_documents_rels" USING btree ("agent_conversations_id");`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  // FK, index and column on payload_locked_documents_rels go before the table (DROP TABLE CASCADE would drop the FK first).
  await db.execute(sql`
   ALTER TABLE "payload_locked_documents_rels" DROP CONSTRAINT "payload_locked_documents_rels_agent_conversations_fk";
  DROP INDEX "payload_locked_documents_rels_agent_conversations_id_idx";
  ALTER TABLE "payload_locked_documents_rels" DROP COLUMN "agent_conversations_id";
  ALTER TABLE "agent_conversations" DISABLE ROW LEVEL SECURITY;
  DROP TABLE "agent_conversations" CASCADE;`)
}
