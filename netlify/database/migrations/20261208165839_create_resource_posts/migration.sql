CREATE TABLE "resource_posts" (
	"slug" text PRIMARY KEY,
	"title" text NOT NULL,
	"author" text NOT NULL,
	"summary" text NOT NULL,
	"body" text NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"published_on" date,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "resource_posts_status" CHECK ("status" in ('draft', 'published', 'archived')),
	CONSTRAINT "resource_posts_publication_date" CHECK ("status" <> 'published' or "published_on" is not null)
);
--> statement-breakpoint
CREATE INDEX "resource_posts_status_published_idx" ON "resource_posts" ("status","published_on");