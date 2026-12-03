CREATE TABLE "hidden_training_courses" (
	"id" text PRIMARY KEY
);
--> statement-breakpoint
CREATE TABLE "training_courses" (
	"id" text PRIMARY KEY,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"title" text NOT NULL,
	"provider" text NOT NULL,
	"url" text NOT NULL,
	"description" text NOT NULL,
	"dates" text DEFAULT '' NOT NULL,
	"fees" text DEFAULT '' NOT NULL,
	"email" text,
	"published_on" date,
	CONSTRAINT "training_courses_status" CHECK ("status" in ('pending', 'published', 'rejected'))
);
