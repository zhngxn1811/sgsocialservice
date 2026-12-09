CREATE TABLE "referral_leads" (
	"id" text PRIMARY KEY,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"first_name" text NOT NULL,
	"last_name" text NOT NULL,
	"email" text NOT NULL
);
--> statement-breakpoint
CREATE INDEX "referral_leads_created_at_idx" ON "referral_leads" ("created_at","id");