import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   CREATE TABLE "legacy_tombstones" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"seed_key" varchar NOT NULL,
  	"stems" jsonb,
  	"seo_filename" varchar,
  	"category_id" integer,
  	"category_slug" varchar,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );
  
  ALTER TABLE "payload_locked_documents_rels" ADD COLUMN "legacy_tombstones_id" integer;
  ALTER TABLE "legacy_tombstones" ADD CONSTRAINT "legacy_tombstones_category_id_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."categories"("id") ON DELETE set null ON UPDATE no action;
  CREATE UNIQUE INDEX "legacy_tombstones_seed_key_idx" ON "legacy_tombstones" USING btree ("seed_key");
  CREATE INDEX "legacy_tombstones_category_idx" ON "legacy_tombstones" USING btree ("category_id");
  CREATE INDEX "legacy_tombstones_updated_at_idx" ON "legacy_tombstones" USING btree ("updated_at");
  CREATE INDEX "legacy_tombstones_created_at_idx" ON "legacy_tombstones" USING btree ("created_at");
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_legacy_tombstones_fk" FOREIGN KEY ("legacy_tombstones_id") REFERENCES "public"."legacy_tombstones"("id") ON DELETE cascade ON UPDATE no action;
  CREATE INDEX "payload_locked_documents_rels_legacy_tombstones_id_idx" ON "payload_locked_documents_rels" USING btree ("legacy_tombstones_id");`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  // Detach the locked-documents FK first: DROP TABLE ... CASCADE would drop it, and the explicit DROP CONSTRAINT then fails.
  await db.execute(sql`
   ALTER TABLE "payload_locked_documents_rels" DROP CONSTRAINT "payload_locked_documents_rels_legacy_tombstones_fk";
  DROP INDEX "payload_locked_documents_rels_legacy_tombstones_id_idx";
  ALTER TABLE "payload_locked_documents_rels" DROP COLUMN "legacy_tombstones_id";
  ALTER TABLE "legacy_tombstones" DISABLE ROW LEVEL SECURITY;
  DROP TABLE "legacy_tombstones" CASCADE;`)
}
