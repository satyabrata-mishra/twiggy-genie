ALTER TABLE "order_previews" ADD COLUMN "prep_minutes" integer NOT NULL;--> statement-breakpoint
ALTER TABLE "order_previews" ADD COLUMN "travel_minutes" integer NOT NULL;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "prep_minutes" integer NOT NULL;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "travel_minutes" integer NOT NULL;