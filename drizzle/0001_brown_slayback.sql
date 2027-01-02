CREATE TABLE "portfolio_pages" (
	"id" text PRIMARY KEY NOT NULL,
	"slug" text NOT NULL,
	"owner_anon_id" text NOT NULL,
	"source_session_id" text,
	"title" text NOT NULL,
	"visibility" text DEFAULT 'draft' NOT NULL,
	"primary_address" text NOT NULL,
	"wallet_addresses" text[] NOT NULL,
	"spec_version" integer DEFAULT 1 NOT NULL,
	"spec_json" jsonb NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"is_template" boolean DEFAULT false NOT NULL,
	"published_at" timestamp with time zone,
	"expires_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "portfolio_pages_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
ALTER TABLE "portfolio_pages" ADD CONSTRAINT "portfolio_pages_source_session_id_agent_sessions_id_fk" FOREIGN KEY ("source_session_id") REFERENCES "public"."agent_sessions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "portfolio_pages_owner_anon_updated_idx" ON "portfolio_pages" USING btree ("owner_anon_id","updated_at" desc);--> statement-breakpoint
CREATE INDEX "portfolio_pages_source_session_idx" ON "portfolio_pages" USING btree ("source_session_id");--> statement-breakpoint
CREATE INDEX "portfolio_pages_expires_at_idx" ON "portfolio_pages" USING btree ("expires_at") WHERE "portfolio_pages"."expires_at" IS NOT NULL;