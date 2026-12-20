ALTER TABLE "ingredients" ALTER COLUMN "current_stock" SET DATA TYPE double precision;--> statement-breakpoint
ALTER TABLE "ingredients" ALTER COLUMN "min_stock" SET DATA TYPE double precision;--> statement-breakpoint
ALTER TABLE "ingredients" ALTER COLUMN "min_stock" SET DEFAULT 50;--> statement-breakpoint
ALTER TABLE "menu_recipes" ALTER COLUMN "quantity_needed" SET DATA TYPE double precision;--> statement-breakpoint
ALTER TABLE "stock_movements" ALTER COLUMN "delta" SET DATA TYPE double precision;--> statement-breakpoint
ALTER TABLE "stock_movements" ALTER COLUMN "balance_after" SET DATA TYPE double precision;--> statement-breakpoint
ALTER TABLE "menu_recipes" ADD COLUMN "usage_unit" varchar(24);