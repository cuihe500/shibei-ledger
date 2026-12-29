CREATE TABLE "ledger_settings" (
	"id" smallint PRIMARY KEY DEFAULT 1 NOT NULL,
	"billing_cycle_start_day" smallint DEFAULT 1 NOT NULL,
	"default_overall_budget_cents" bigint,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ledger_settings_singleton" CHECK ("ledger_settings"."id" = 1),
	CONSTRAINT "ledger_settings_cycle_day_range" CHECK ("ledger_settings"."billing_cycle_start_day" between 1 and 28),
	CONSTRAINT "ledger_settings_default_budget_positive" CHECK ("ledger_settings"."default_overall_budget_cents" is null or "ledger_settings"."default_overall_budget_cents" > 0)
);
--> statement-breakpoint
INSERT INTO "ledger_settings" ("id", "billing_cycle_start_day", "default_overall_budget_cents")
VALUES (1, 1, NULL)
ON CONFLICT ("id") DO NOTHING;
