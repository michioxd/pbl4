ALTER TABLE "vehicles" ADD COLUMN "owner_user_id" uuid;--> statement-breakpoint
ALTER TABLE "vehicles" ADD COLUMN "owner_removed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "vehicles" ADD CONSTRAINT "vehicles_owner_user_id_users_id_fk" FOREIGN KEY ("owner_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
