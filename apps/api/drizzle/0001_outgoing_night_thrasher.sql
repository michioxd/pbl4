ALTER TABLE "plate_detections" ADD COLUMN "verified" boolean;--> statement-breakpoint
ALTER TABLE "plate_detections" ADD COLUMN "verified_by" uuid;--> statement-breakpoint
ALTER TABLE "plate_detections" ADD COLUMN "verified_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "plate_detections" ADD COLUMN "verification_reason" text;--> statement-breakpoint
ALTER TABLE "parking_sessions" ADD COLUMN "lot_id" uuid NOT NULL;--> statement-breakpoint
ALTER TABLE "parking_sessions" ADD CONSTRAINT "parking_sessions_lot_id_parking_lots_id_fk" FOREIGN KEY ("lot_id") REFERENCES "public"."parking_lots"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
CREATE UNIQUE INDEX sessions_active_plate ON parking_sessions (lot_id, license_plate) WHERE status NOT IN ('COMPLETED','CANCELLED');
--> statement-breakpoint
CREATE UNIQUE INDEX sessions_active_space ON parking_sessions (space_id) WHERE status NOT IN ('COMPLETED','CANCELLED');
--> statement-breakpoint
CREATE INDEX sessions_entry_idx ON parking_sessions (entry_time);
--> statement-breakpoint
CREATE INDEX detections_capture_idx ON plate_detections (captured_at);
--> statement-breakpoint
CREATE INDEX payments_processed_idx ON payments (processed_at);
--> statement-breakpoint
ALTER TABLE payments ADD CONSTRAINT payment_nonnegative CHECK (amount_vnd >= 0);
--> statement-breakpoint
ALTER TABLE pricing_rules ADD CONSTRAINT pricing_valid CHECK (base_fee_vnd >= 0 AND additional_fee_vnd >= 0 AND base_minutes > 0 AND additional_minutes > 0 AND (max_daily_fee_vnd IS NULL OR max_daily_fee_vnd >= 0));
--> statement-breakpoint
ALTER TABLE parking_sessions ADD CONSTRAINT session_fee_valid CHECK ((final_fee_vnd IS NULL OR final_fee_vnd >= 0) AND (exit_time IS NULL OR exit_time >= entry_time));
--> statement-breakpoint
CREATE UNIQUE INDEX space_zone_code ON parking_spaces(zone_id,code);
