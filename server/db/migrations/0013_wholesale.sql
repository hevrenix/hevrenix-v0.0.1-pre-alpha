CREATE TABLE "wholesale_prices" (
	"tenant_id" uuid NOT NULL,
	"product_id" varchar(20) NOT NULL,
	"customer_id" varchar(20) NOT NULL,
	"terms" jsonb NOT NULL,
	CONSTRAINT "wholesale_prices_tenant_id_product_id_customer_id_pk" PRIMARY KEY("tenant_id","product_id","customer_id")
);
--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "wholesale" jsonb;--> statement-breakpoint
ALTER TABLE "wholesale_prices" ADD CONSTRAINT "wholesale_prices_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wholesale_prices" ADD CONSTRAINT "wholesale_prices_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wholesale_prices" ADD CONSTRAINT "wholesale_prices_customer_id_current_accounts_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."current_accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "invoice_wholesale_request" ON "invoices" USING btree ("tenant_id",("wholesale"->>'requestId')) WHERE "invoices"."wholesale" is not null;