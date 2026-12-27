CREATE TABLE "customer_vehicles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"customer_id" varchar(20) NOT NULL,
	"plate" varchar(16),
	"vin" varchar(17),
	"make" varchar(90) NOT NULL,
	"model" varchar(90) NOT NULL,
	"year" integer NOT NULL,
	"engine" varchar(90) NOT NULL,
	"revision" uuid DEFAULT gen_random_uuid() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "vehicle_identity" CHECK ("customer_vehicles"."plate" is not null or "customer_vehicles"."vin" is not null)
);
--> statement-breakpoint
ALTER TABLE "customer_vehicles" ADD CONSTRAINT "customer_vehicles_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_vehicles" ADD CONSTRAINT "customer_vehicles_customer_id_current_accounts_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."current_accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "vehicle_customer_idx" ON "customer_vehicles" USING btree ("tenant_id","customer_id");--> statement-breakpoint
CREATE UNIQUE INDEX "vehicle_plate_idx" ON "customer_vehicles" USING btree ("tenant_id","plate");--> statement-breakpoint
CREATE UNIQUE INDEX "vehicle_vin_idx" ON "customer_vehicles" USING btree ("tenant_id","vin");