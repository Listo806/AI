BEGIN;

        CREATE TABLE IF NOT EXISTS business_categories (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          team_id UUID NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
          created_by UUID,
          name TEXT NOT NULL,
          description TEXT,
          active BOOLEAN NOT NULL DEFAULT TRUE,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );

        CREATE TABLE IF NOT EXISTS business_products (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          team_id UUID NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
          created_by UUID,
          category_id UUID REFERENCES business_categories(id) ON DELETE SET NULL,
          name TEXT NOT NULL,
          sku TEXT,
          description TEXT,
          unit_price NUMERIC(14,2) NOT NULL DEFAULT 0,
          currency VARCHAR(8) NOT NULL DEFAULT 'USD',
          taxable BOOLEAN NOT NULL DEFAULT TRUE,
          active BOOLEAN NOT NULL DEFAULT TRUE,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );

        CREATE TABLE IF NOT EXISTS business_services (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          team_id UUID NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
          created_by UUID,
          category_id UUID REFERENCES business_categories(id) ON DELETE SET NULL,
          name TEXT NOT NULL,
          code TEXT,
          description TEXT,
          unit_price NUMERIC(14,2) NOT NULL DEFAULT 0,
          currency VARCHAR(8) NOT NULL DEFAULT 'USD',
          taxable BOOLEAN NOT NULL DEFAULT TRUE,
          active BOOLEAN NOT NULL DEFAULT TRUE,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );

        CREATE TABLE IF NOT EXISTS business_price_lists (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          team_id UUID NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
          created_by UUID,
          name TEXT NOT NULL,
          description TEXT,
          currency VARCHAR(8) NOT NULL DEFAULT 'USD',
          active BOOLEAN NOT NULL DEFAULT TRUE,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );

        CREATE TABLE IF NOT EXISTS business_price_list_items (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          team_id UUID NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
          price_list_id UUID NOT NULL REFERENCES business_price_lists(id) ON DELETE CASCADE,
          item_type VARCHAR(20) NOT NULL,
          item_id UUID NOT NULL,
          unit_price NUMERIC(14,2) NOT NULL DEFAULT 0,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          UNIQUE(price_list_id, item_type, item_id)
        );

        CREATE TABLE IF NOT EXISTS business_estimates (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          team_id UUID NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
          created_by UUID,
          estimate_number TEXT NOT NULL,
          contact_id UUID,
          customer_name TEXT,
          status VARCHAR(30) NOT NULL DEFAULT 'draft',
          valid_until DATE,
          currency VARCHAR(8) NOT NULL DEFAULT 'USD',
          subtotal NUMERIC(14,2) NOT NULL DEFAULT 0,
          tax_amount NUMERIC(14,2) NOT NULL DEFAULT 0,
          discount_amount NUMERIC(14,2) NOT NULL DEFAULT 0,
          total NUMERIC(14,2) NOT NULL DEFAULT 0,
          notes TEXT,
          sent_at TIMESTAMPTZ,
          accepted_at TIMESTAMPTZ,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );

        CREATE TABLE IF NOT EXISTS business_estimate_items (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          team_id UUID NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
          estimate_id UUID NOT NULL REFERENCES business_estimates(id) ON DELETE CASCADE,
          item_type VARCHAR(20),
          item_id UUID,
          description TEXT NOT NULL,
          quantity NUMERIC(12,2) NOT NULL DEFAULT 1,
          unit_price NUMERIC(14,2) NOT NULL DEFAULT 0,
          tax_rate NUMERIC(7,4) NOT NULL DEFAULT 0,
          line_total NUMERIC(14,2) NOT NULL DEFAULT 0,
          sort_order INT NOT NULL DEFAULT 0
        );

        CREATE TABLE IF NOT EXISTS business_invoices (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          team_id UUID NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
          created_by UUID,
          estimate_id UUID REFERENCES business_estimates(id) ON DELETE SET NULL,
          invoice_number TEXT NOT NULL,
          contact_id UUID,
          customer_name TEXT,
          status VARCHAR(30) NOT NULL DEFAULT 'draft',
          issue_date DATE NOT NULL DEFAULT CURRENT_DATE,
          due_date DATE,
          currency VARCHAR(8) NOT NULL DEFAULT 'USD',
          subtotal NUMERIC(14,2) NOT NULL DEFAULT 0,
          tax_amount NUMERIC(14,2) NOT NULL DEFAULT 0,
          discount_amount NUMERIC(14,2) NOT NULL DEFAULT 0,
          total NUMERIC(14,2) NOT NULL DEFAULT 0,
          amount_paid NUMERIC(14,2) NOT NULL DEFAULT 0,
          outstanding NUMERIC(14,2) NOT NULL DEFAULT 0,
          notes TEXT,
          paid_at TIMESTAMPTZ,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );

        CREATE TABLE IF NOT EXISTS business_invoice_items (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          team_id UUID NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
          invoice_id UUID NOT NULL REFERENCES business_invoices(id) ON DELETE CASCADE,
          item_type VARCHAR(20),
          item_id UUID,
          description TEXT NOT NULL,
          quantity NUMERIC(12,2) NOT NULL DEFAULT 1,
          unit_price NUMERIC(14,2) NOT NULL DEFAULT 0,
          tax_rate NUMERIC(7,4) NOT NULL DEFAULT 0,
          line_total NUMERIC(14,2) NOT NULL DEFAULT 0,
          sort_order INT NOT NULL DEFAULT 0
        );

        CREATE TABLE IF NOT EXISTS business_invoice_payments (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          team_id UUID NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
          created_by UUID,
          invoice_id UUID NOT NULL REFERENCES business_invoices(id) ON DELETE CASCADE,
          amount NUMERIC(14,2) NOT NULL,
          currency VARCHAR(8) NOT NULL DEFAULT 'USD',
          method TEXT,
          reference TEXT,
          status VARCHAR(30) NOT NULL DEFAULT 'succeeded',
          paid_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          notes TEXT,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );

        CREATE TABLE IF NOT EXISTS business_expenses (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          team_id UUID NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
          created_by UUID,
          vendor TEXT,
          description TEXT NOT NULL,
          category TEXT,
          amount NUMERIC(14,2) NOT NULL DEFAULT 0,
          currency VARCHAR(8) NOT NULL DEFAULT 'USD',
          expense_date DATE NOT NULL DEFAULT CURRENT_DATE,
          status VARCHAR(30) NOT NULL DEFAULT 'recorded',
          notes TEXT,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );

        CREATE TABLE IF NOT EXISTS business_follow_ups (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          team_id UUID NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
          created_by UUID,
          contact_id UUID,
          title TEXT NOT NULL,
          notes TEXT,
          status VARCHAR(30) NOT NULL DEFAULT 'open',
          priority VARCHAR(20) NOT NULL DEFAULT 'medium',
          due_at TIMESTAMPTZ,
          assigned_to UUID,
          completed_at TIMESTAMPTZ,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );

        CREATE TABLE IF NOT EXISTS business_work_items (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          team_id UUID NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
          created_by UUID,
          title TEXT NOT NULL,
          description TEXT,
          status VARCHAR(30) NOT NULL DEFAULT 'open',
          priority VARCHAR(20) NOT NULL DEFAULT 'medium',
          assigned_to UUID,
          due_at TIMESTAMPTZ,
          completed_at TIMESTAMPTZ,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );

        CREATE TABLE IF NOT EXISTS business_companies (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          team_id UUID NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
          created_by UUID,
          name TEXT NOT NULL,
          email TEXT,
          phone TEXT,
          website TEXT,
          notes TEXT,
          active BOOLEAN NOT NULL DEFAULT TRUE,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );

        CREATE TABLE IF NOT EXISTS business_customer_groups (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          team_id UUID NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
          created_by UUID,
          name TEXT NOT NULL,
          description TEXT,
          active BOOLEAN NOT NULL DEFAULT TRUE,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );

        CREATE TABLE IF NOT EXISTS business_segments (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          team_id UUID NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
          created_by UUID,
          name TEXT NOT NULL,
          description TEXT,
          active BOOLEAN NOT NULL DEFAULT TRUE,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );

        CREATE TABLE IF NOT EXISTS business_activity (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          team_id UUID NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
          user_id UUID,
          entity_type VARCHAR(50) NOT NULL,
          entity_id UUID,
          action VARCHAR(50) NOT NULL,
          title TEXT NOT NULL,
          details TEXT,
          amount NUMERIC(14,2),
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );

        CREATE TABLE IF NOT EXISTS business_settings (
          team_id UUID PRIMARY KEY REFERENCES teams(id) ON DELETE CASCADE,
          currency VARCHAR(8) NOT NULL DEFAULT 'USD',
          invoice_prefix VARCHAR(20) NOT NULL DEFAULT 'INV',
          estimate_prefix VARCHAR(20) NOT NULL DEFAULT 'EST',
          payment_terms_days INT NOT NULL DEFAULT 30,
          tax_rate NUMERIC(7,4) NOT NULL DEFAULT 0,
          updated_by UUID,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );

        CREATE INDEX IF NOT EXISTS idx_business_estimates_team ON business_estimates(team_id);
        CREATE INDEX IF NOT EXISTS idx_business_invoices_team ON business_invoices(team_id);
        CREATE INDEX IF NOT EXISTS idx_business_payments_team ON business_invoice_payments(team_id);
        CREATE INDEX IF NOT EXISTS idx_business_products_team ON business_products(team_id);
        CREATE INDEX IF NOT EXISTS idx_business_services_team ON business_services(team_id);
        CREATE INDEX IF NOT EXISTS idx_business_activity_team_created ON business_activity(team_id, created_at DESC);
      
CREATE OR REPLACE FUNCTION business_legacy_scope_fill() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.workspace_instance_id IS NULL THEN
 SELECT e.id INTO NEW.workspace_instance_id FROM workspace_entitlements e WHERE e.team_id=NEW.team_id AND e.workspace_id='business' AND e.status='active' AND NOT EXISTS (SELECT 1 FROM workspace_entitlements x WHERE x.team_id=e.team_id AND x.id<>e.id);
 END IF;
 RETURN NEW;
END $$;
ALTER TABLE business_categories ADD COLUMN IF NOT EXISTS workspace_instance_id uuid;
ALTER TABLE business_categories ADD CONSTRAINT business_categories_instance_fk FOREIGN KEY (team_id, workspace_instance_id) REFERENCES workspace_entitlements(team_id,id) NOT VALID;
CREATE INDEX IF NOT EXISTS business_categories_instance_idx ON business_categories(team_id,workspace_instance_id);
UPDATE business_categories r SET workspace_instance_id=e.id FROM workspace_entitlements e WHERE r.team_id=e.team_id AND r.workspace_instance_id IS NULL AND e.workspace_id='business' AND e.status='active' AND NOT EXISTS (SELECT 1 FROM workspace_entitlements x WHERE x.team_id=e.team_id AND x.id<>e.id);
CREATE TRIGGER business_categories_legacy_scope BEFORE INSERT ON business_categories FOR EACH ROW EXECUTE FUNCTION business_legacy_scope_fill();
ALTER TABLE business_products ADD COLUMN IF NOT EXISTS workspace_instance_id uuid;
ALTER TABLE business_products ADD CONSTRAINT business_products_instance_fk FOREIGN KEY (team_id, workspace_instance_id) REFERENCES workspace_entitlements(team_id,id) NOT VALID;
CREATE INDEX IF NOT EXISTS business_products_instance_idx ON business_products(team_id,workspace_instance_id);
UPDATE business_products r SET workspace_instance_id=e.id FROM workspace_entitlements e WHERE r.team_id=e.team_id AND r.workspace_instance_id IS NULL AND e.workspace_id='business' AND e.status='active' AND NOT EXISTS (SELECT 1 FROM workspace_entitlements x WHERE x.team_id=e.team_id AND x.id<>e.id);
CREATE TRIGGER business_products_legacy_scope BEFORE INSERT ON business_products FOR EACH ROW EXECUTE FUNCTION business_legacy_scope_fill();
ALTER TABLE business_services ADD COLUMN IF NOT EXISTS workspace_instance_id uuid;
ALTER TABLE business_services ADD CONSTRAINT business_services_instance_fk FOREIGN KEY (team_id, workspace_instance_id) REFERENCES workspace_entitlements(team_id,id) NOT VALID;
CREATE INDEX IF NOT EXISTS business_services_instance_idx ON business_services(team_id,workspace_instance_id);
UPDATE business_services r SET workspace_instance_id=e.id FROM workspace_entitlements e WHERE r.team_id=e.team_id AND r.workspace_instance_id IS NULL AND e.workspace_id='business' AND e.status='active' AND NOT EXISTS (SELECT 1 FROM workspace_entitlements x WHERE x.team_id=e.team_id AND x.id<>e.id);
CREATE TRIGGER business_services_legacy_scope BEFORE INSERT ON business_services FOR EACH ROW EXECUTE FUNCTION business_legacy_scope_fill();
ALTER TABLE business_price_lists ADD COLUMN IF NOT EXISTS workspace_instance_id uuid;
ALTER TABLE business_price_lists ADD CONSTRAINT business_price_lists_instance_fk FOREIGN KEY (team_id, workspace_instance_id) REFERENCES workspace_entitlements(team_id,id) NOT VALID;
CREATE INDEX IF NOT EXISTS business_price_lists_instance_idx ON business_price_lists(team_id,workspace_instance_id);
UPDATE business_price_lists r SET workspace_instance_id=e.id FROM workspace_entitlements e WHERE r.team_id=e.team_id AND r.workspace_instance_id IS NULL AND e.workspace_id='business' AND e.status='active' AND NOT EXISTS (SELECT 1 FROM workspace_entitlements x WHERE x.team_id=e.team_id AND x.id<>e.id);
CREATE TRIGGER business_price_lists_legacy_scope BEFORE INSERT ON business_price_lists FOR EACH ROW EXECUTE FUNCTION business_legacy_scope_fill();
ALTER TABLE business_price_list_items ADD COLUMN IF NOT EXISTS workspace_instance_id uuid;
ALTER TABLE business_price_list_items ADD CONSTRAINT business_price_list_items_instance_fk FOREIGN KEY (team_id, workspace_instance_id) REFERENCES workspace_entitlements(team_id,id) NOT VALID;
CREATE INDEX IF NOT EXISTS business_price_list_items_instance_idx ON business_price_list_items(team_id,workspace_instance_id);
UPDATE business_price_list_items r SET workspace_instance_id=e.id FROM workspace_entitlements e WHERE r.team_id=e.team_id AND r.workspace_instance_id IS NULL AND e.workspace_id='business' AND e.status='active' AND NOT EXISTS (SELECT 1 FROM workspace_entitlements x WHERE x.team_id=e.team_id AND x.id<>e.id);
CREATE TRIGGER business_price_list_items_legacy_scope BEFORE INSERT ON business_price_list_items FOR EACH ROW EXECUTE FUNCTION business_legacy_scope_fill();
ALTER TABLE business_estimates ADD COLUMN IF NOT EXISTS workspace_instance_id uuid;
ALTER TABLE business_estimates ADD CONSTRAINT business_estimates_instance_fk FOREIGN KEY (team_id, workspace_instance_id) REFERENCES workspace_entitlements(team_id,id) NOT VALID;
CREATE INDEX IF NOT EXISTS business_estimates_instance_idx ON business_estimates(team_id,workspace_instance_id);
UPDATE business_estimates r SET workspace_instance_id=e.id FROM workspace_entitlements e WHERE r.team_id=e.team_id AND r.workspace_instance_id IS NULL AND e.workspace_id='business' AND e.status='active' AND NOT EXISTS (SELECT 1 FROM workspace_entitlements x WHERE x.team_id=e.team_id AND x.id<>e.id);
CREATE TRIGGER business_estimates_legacy_scope BEFORE INSERT ON business_estimates FOR EACH ROW EXECUTE FUNCTION business_legacy_scope_fill();
ALTER TABLE business_estimate_items ADD COLUMN IF NOT EXISTS workspace_instance_id uuid;
ALTER TABLE business_estimate_items ADD CONSTRAINT business_estimate_items_instance_fk FOREIGN KEY (team_id, workspace_instance_id) REFERENCES workspace_entitlements(team_id,id) NOT VALID;
CREATE INDEX IF NOT EXISTS business_estimate_items_instance_idx ON business_estimate_items(team_id,workspace_instance_id);
UPDATE business_estimate_items r SET workspace_instance_id=e.id FROM workspace_entitlements e WHERE r.team_id=e.team_id AND r.workspace_instance_id IS NULL AND e.workspace_id='business' AND e.status='active' AND NOT EXISTS (SELECT 1 FROM workspace_entitlements x WHERE x.team_id=e.team_id AND x.id<>e.id);
CREATE TRIGGER business_estimate_items_legacy_scope BEFORE INSERT ON business_estimate_items FOR EACH ROW EXECUTE FUNCTION business_legacy_scope_fill();
ALTER TABLE business_invoices ADD COLUMN IF NOT EXISTS workspace_instance_id uuid;
ALTER TABLE business_invoices ADD CONSTRAINT business_invoices_instance_fk FOREIGN KEY (team_id, workspace_instance_id) REFERENCES workspace_entitlements(team_id,id) NOT VALID;
CREATE INDEX IF NOT EXISTS business_invoices_instance_idx ON business_invoices(team_id,workspace_instance_id);
UPDATE business_invoices r SET workspace_instance_id=e.id FROM workspace_entitlements e WHERE r.team_id=e.team_id AND r.workspace_instance_id IS NULL AND e.workspace_id='business' AND e.status='active' AND NOT EXISTS (SELECT 1 FROM workspace_entitlements x WHERE x.team_id=e.team_id AND x.id<>e.id);
CREATE TRIGGER business_invoices_legacy_scope BEFORE INSERT ON business_invoices FOR EACH ROW EXECUTE FUNCTION business_legacy_scope_fill();
ALTER TABLE business_invoice_items ADD COLUMN IF NOT EXISTS workspace_instance_id uuid;
ALTER TABLE business_invoice_items ADD CONSTRAINT business_invoice_items_instance_fk FOREIGN KEY (team_id, workspace_instance_id) REFERENCES workspace_entitlements(team_id,id) NOT VALID;
CREATE INDEX IF NOT EXISTS business_invoice_items_instance_idx ON business_invoice_items(team_id,workspace_instance_id);
UPDATE business_invoice_items r SET workspace_instance_id=e.id FROM workspace_entitlements e WHERE r.team_id=e.team_id AND r.workspace_instance_id IS NULL AND e.workspace_id='business' AND e.status='active' AND NOT EXISTS (SELECT 1 FROM workspace_entitlements x WHERE x.team_id=e.team_id AND x.id<>e.id);
CREATE TRIGGER business_invoice_items_legacy_scope BEFORE INSERT ON business_invoice_items FOR EACH ROW EXECUTE FUNCTION business_legacy_scope_fill();
ALTER TABLE business_invoice_payments ADD COLUMN IF NOT EXISTS workspace_instance_id uuid;
ALTER TABLE business_invoice_payments ADD CONSTRAINT business_invoice_payments_instance_fk FOREIGN KEY (team_id, workspace_instance_id) REFERENCES workspace_entitlements(team_id,id) NOT VALID;
CREATE INDEX IF NOT EXISTS business_invoice_payments_instance_idx ON business_invoice_payments(team_id,workspace_instance_id);
UPDATE business_invoice_payments r SET workspace_instance_id=e.id FROM workspace_entitlements e WHERE r.team_id=e.team_id AND r.workspace_instance_id IS NULL AND e.workspace_id='business' AND e.status='active' AND NOT EXISTS (SELECT 1 FROM workspace_entitlements x WHERE x.team_id=e.team_id AND x.id<>e.id);
CREATE TRIGGER business_invoice_payments_legacy_scope BEFORE INSERT ON business_invoice_payments FOR EACH ROW EXECUTE FUNCTION business_legacy_scope_fill();
ALTER TABLE business_expenses ADD COLUMN IF NOT EXISTS workspace_instance_id uuid;
ALTER TABLE business_expenses ADD CONSTRAINT business_expenses_instance_fk FOREIGN KEY (team_id, workspace_instance_id) REFERENCES workspace_entitlements(team_id,id) NOT VALID;
CREATE INDEX IF NOT EXISTS business_expenses_instance_idx ON business_expenses(team_id,workspace_instance_id);
UPDATE business_expenses r SET workspace_instance_id=e.id FROM workspace_entitlements e WHERE r.team_id=e.team_id AND r.workspace_instance_id IS NULL AND e.workspace_id='business' AND e.status='active' AND NOT EXISTS (SELECT 1 FROM workspace_entitlements x WHERE x.team_id=e.team_id AND x.id<>e.id);
CREATE TRIGGER business_expenses_legacy_scope BEFORE INSERT ON business_expenses FOR EACH ROW EXECUTE FUNCTION business_legacy_scope_fill();
ALTER TABLE business_follow_ups ADD COLUMN IF NOT EXISTS workspace_instance_id uuid;
ALTER TABLE business_follow_ups ADD CONSTRAINT business_follow_ups_instance_fk FOREIGN KEY (team_id, workspace_instance_id) REFERENCES workspace_entitlements(team_id,id) NOT VALID;
CREATE INDEX IF NOT EXISTS business_follow_ups_instance_idx ON business_follow_ups(team_id,workspace_instance_id);
UPDATE business_follow_ups r SET workspace_instance_id=e.id FROM workspace_entitlements e WHERE r.team_id=e.team_id AND r.workspace_instance_id IS NULL AND e.workspace_id='business' AND e.status='active' AND NOT EXISTS (SELECT 1 FROM workspace_entitlements x WHERE x.team_id=e.team_id AND x.id<>e.id);
CREATE TRIGGER business_follow_ups_legacy_scope BEFORE INSERT ON business_follow_ups FOR EACH ROW EXECUTE FUNCTION business_legacy_scope_fill();
ALTER TABLE business_work_items ADD COLUMN IF NOT EXISTS workspace_instance_id uuid;
ALTER TABLE business_work_items ADD CONSTRAINT business_work_items_instance_fk FOREIGN KEY (team_id, workspace_instance_id) REFERENCES workspace_entitlements(team_id,id) NOT VALID;
CREATE INDEX IF NOT EXISTS business_work_items_instance_idx ON business_work_items(team_id,workspace_instance_id);
UPDATE business_work_items r SET workspace_instance_id=e.id FROM workspace_entitlements e WHERE r.team_id=e.team_id AND r.workspace_instance_id IS NULL AND e.workspace_id='business' AND e.status='active' AND NOT EXISTS (SELECT 1 FROM workspace_entitlements x WHERE x.team_id=e.team_id AND x.id<>e.id);
CREATE TRIGGER business_work_items_legacy_scope BEFORE INSERT ON business_work_items FOR EACH ROW EXECUTE FUNCTION business_legacy_scope_fill();
ALTER TABLE business_companies ADD COLUMN IF NOT EXISTS workspace_instance_id uuid;
ALTER TABLE business_companies ADD CONSTRAINT business_companies_instance_fk FOREIGN KEY (team_id, workspace_instance_id) REFERENCES workspace_entitlements(team_id,id) NOT VALID;
CREATE INDEX IF NOT EXISTS business_companies_instance_idx ON business_companies(team_id,workspace_instance_id);
UPDATE business_companies r SET workspace_instance_id=e.id FROM workspace_entitlements e WHERE r.team_id=e.team_id AND r.workspace_instance_id IS NULL AND e.workspace_id='business' AND e.status='active' AND NOT EXISTS (SELECT 1 FROM workspace_entitlements x WHERE x.team_id=e.team_id AND x.id<>e.id);
CREATE TRIGGER business_companies_legacy_scope BEFORE INSERT ON business_companies FOR EACH ROW EXECUTE FUNCTION business_legacy_scope_fill();
ALTER TABLE business_customer_groups ADD COLUMN IF NOT EXISTS workspace_instance_id uuid;
ALTER TABLE business_customer_groups ADD CONSTRAINT business_customer_groups_instance_fk FOREIGN KEY (team_id, workspace_instance_id) REFERENCES workspace_entitlements(team_id,id) NOT VALID;
CREATE INDEX IF NOT EXISTS business_customer_groups_instance_idx ON business_customer_groups(team_id,workspace_instance_id);
UPDATE business_customer_groups r SET workspace_instance_id=e.id FROM workspace_entitlements e WHERE r.team_id=e.team_id AND r.workspace_instance_id IS NULL AND e.workspace_id='business' AND e.status='active' AND NOT EXISTS (SELECT 1 FROM workspace_entitlements x WHERE x.team_id=e.team_id AND x.id<>e.id);
CREATE TRIGGER business_customer_groups_legacy_scope BEFORE INSERT ON business_customer_groups FOR EACH ROW EXECUTE FUNCTION business_legacy_scope_fill();
ALTER TABLE business_segments ADD COLUMN IF NOT EXISTS workspace_instance_id uuid;
ALTER TABLE business_segments ADD CONSTRAINT business_segments_instance_fk FOREIGN KEY (team_id, workspace_instance_id) REFERENCES workspace_entitlements(team_id,id) NOT VALID;
CREATE INDEX IF NOT EXISTS business_segments_instance_idx ON business_segments(team_id,workspace_instance_id);
UPDATE business_segments r SET workspace_instance_id=e.id FROM workspace_entitlements e WHERE r.team_id=e.team_id AND r.workspace_instance_id IS NULL AND e.workspace_id='business' AND e.status='active' AND NOT EXISTS (SELECT 1 FROM workspace_entitlements x WHERE x.team_id=e.team_id AND x.id<>e.id);
CREATE TRIGGER business_segments_legacy_scope BEFORE INSERT ON business_segments FOR EACH ROW EXECUTE FUNCTION business_legacy_scope_fill();
ALTER TABLE business_activity ADD COLUMN IF NOT EXISTS workspace_instance_id uuid;
ALTER TABLE business_activity ADD CONSTRAINT business_activity_instance_fk FOREIGN KEY (team_id, workspace_instance_id) REFERENCES workspace_entitlements(team_id,id) NOT VALID;
CREATE INDEX IF NOT EXISTS business_activity_instance_idx ON business_activity(team_id,workspace_instance_id);
UPDATE business_activity r SET workspace_instance_id=e.id FROM workspace_entitlements e WHERE r.team_id=e.team_id AND r.workspace_instance_id IS NULL AND e.workspace_id='business' AND e.status='active' AND NOT EXISTS (SELECT 1 FROM workspace_entitlements x WHERE x.team_id=e.team_id AND x.id<>e.id);
CREATE TRIGGER business_activity_legacy_scope BEFORE INSERT ON business_activity FOR EACH ROW EXECUTE FUNCTION business_legacy_scope_fill();
ALTER TABLE business_settings ADD COLUMN IF NOT EXISTS workspace_instance_id uuid;
ALTER TABLE business_settings ADD CONSTRAINT business_settings_instance_fk FOREIGN KEY (team_id, workspace_instance_id) REFERENCES workspace_entitlements(team_id,id) NOT VALID;
CREATE INDEX IF NOT EXISTS business_settings_instance_idx ON business_settings(team_id,workspace_instance_id);
UPDATE business_settings r SET workspace_instance_id=e.id FROM workspace_entitlements e WHERE r.team_id=e.team_id AND r.workspace_instance_id IS NULL AND e.workspace_id='business' AND e.status='active' AND NOT EXISTS (SELECT 1 FROM workspace_entitlements x WHERE x.team_id=e.team_id AND x.id<>e.id);
CREATE TRIGGER business_settings_legacy_scope BEFORE INSERT ON business_settings FOR EACH ROW EXECUTE FUNCTION business_legacy_scope_fill();
COMMIT;
