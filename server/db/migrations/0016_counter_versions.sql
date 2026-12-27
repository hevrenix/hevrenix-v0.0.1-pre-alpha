CREATE TABLE "counter_versions" (
	"tenant_id" uuid PRIMARY KEY NOT NULL,
	"cards" uuid DEFAULT gen_random_uuid() NOT NULL,
	"stock" uuid DEFAULT gen_random_uuid() NOT NULL
);
--> statement-breakpoint
-- One invalidation per affected tenant and statement, including bulk imports.
CREATE FUNCTION public.mark_counter_changes() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  affected text;
BEGIN
  IF TG_OP = 'TRUNCATE' THEN
    UPDATE public.counter_versions SET cards=gen_random_uuid(), stock=gen_random_uuid();
    RETURN NULL;
  END IF;
  affected := CASE TG_OP
    WHEN 'INSERT' THEN 'SELECT tenant_id FROM new_rows'
    WHEN 'DELETE' THEN 'SELECT tenant_id FROM old_rows'
    ELSE 'SELECT tenant_id FROM new_rows UNION SELECT tenant_id FROM old_rows'
  END;
  EXECUTE format('INSERT INTO public.counter_versions(tenant_id)
    SELECT DISTINCT tenant_id FROM (%s) changed WHERE tenant_id IS NOT NULL ORDER BY tenant_id
    ON CONFLICT(tenant_id) DO UPDATE SET %I=gen_random_uuid()', affected, TG_ARGV[0]);
  RETURN NULL;
END $$;
--> statement-breakpoint
DO $$
DECLARE
  tbl text;
  field_name text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['products','stock_movements'] LOOP
    field_name := CASE WHEN tbl='products' THEN 'cards' ELSE 'stock' END;
    EXECUTE format('CREATE TRIGGER counter_insert AFTER INSERT ON public.%I REFERENCING NEW TABLE AS new_rows
      FOR EACH STATEMENT EXECUTE FUNCTION public.mark_counter_changes(%L)',tbl,field_name);
    EXECUTE format('CREATE TRIGGER counter_update AFTER UPDATE ON public.%I REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows
      FOR EACH STATEMENT EXECUTE FUNCTION public.mark_counter_changes(%L)',tbl,field_name);
    EXECUTE format('CREATE TRIGGER counter_delete AFTER DELETE ON public.%I REFERENCING OLD TABLE AS old_rows
      FOR EACH STATEMENT EXECUTE FUNCTION public.mark_counter_changes(%L)',tbl,field_name);
    EXECUTE format('CREATE TRIGGER counter_truncate AFTER TRUNCATE ON public.%I
      FOR EACH STATEMENT EXECUTE FUNCTION public.mark_counter_changes(%L)',tbl,field_name);
  END LOOP;
END $$;
