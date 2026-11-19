CREATE TYPE "public"."wallet_transaction_type" AS ENUM('TOPUP', 'CHARGE', 'REFUND');--> statement-breakpoint
ALTER TYPE "public"."payment_method" ADD VALUE 'WALLET';--> statement-breakpoint
CREATE TABLE "wallet_transactions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"type" "wallet_transaction_type" NOT NULL,
	"amount_vnd" integer NOT NULL,
	"balance_after_vnd" integer NOT NULL,
	"session_id" uuid,
	"provider_ref" varchar(256),
	"idempotency_key" varchar(128),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "wallet_transactions_amount_positive" CHECK ("wallet_transactions"."amount_vnd" > 0),
	CONSTRAINT "wallet_transactions_balance_non_negative" CHECK ("wallet_transactions"."balance_after_vnd" >= 0)
);
--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "balance_vnd" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "wallet_transactions" ADD CONSTRAINT "wallet_transactions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wallet_transactions" ADD CONSTRAINT "wallet_transactions_session_id_parking_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."parking_sessions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "wallet_transactions_user_idempotency" ON "wallet_transactions" USING btree ("user_id","idempotency_key");--> statement-breakpoint
CREATE UNIQUE INDEX "wallet_transactions_one_charge_per_session" ON "wallet_transactions" USING btree ("session_id") WHERE "wallet_transactions"."type" = 'CHARGE';--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_balance_non_negative" CHECK ("users"."balance_vnd" >= 0);
