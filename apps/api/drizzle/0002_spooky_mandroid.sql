DO $$ BEGIN
  IF (SELECT count(*) FROM parking_lots) > 1 THEN
    RAISE EXCEPTION 'Single-site migration requires exactly one parking site. Consolidate existing sites explicitly before retrying; no data has been deleted.';
  END IF;
END $$;
--> statement-breakpoint
CREATE UNIQUE INDEX "parking_single_site" ON "parking_lots" USING btree ((true));