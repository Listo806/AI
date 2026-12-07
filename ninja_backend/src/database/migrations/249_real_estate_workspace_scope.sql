BEGIN;
CREATE TABLE IF NOT EXISTS real_estate_showings (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        team_id UUID,
        created_by UUID NOT NULL,
        property_id UUID,
        buyer_lead_id UUID,
        agent_id UUID,
        scheduled_at TIMESTAMPTZ,
        status TEXT NOT NULL DEFAULT 'scheduled',
        notes TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
CREATE INDEX IF NOT EXISTS idx_re_showings_team ON real_estate_showings(team_id);
CREATE INDEX IF NOT EXISTS idx_re_showings_property ON real_estate_showings(property_id);
CREATE TABLE IF NOT EXISTS real_estate_offers (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        team_id UUID,
        created_by UUID NOT NULL,
        property_id UUID,
        buyer_lead_id UUID,
        amount NUMERIC(14,2),
        asking_price NUMERIC(14,2),
        status TEXT NOT NULL DEFAULT 'pending',
        offer_date DATE NOT NULL DEFAULT CURRENT_DATE,
        notes TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
CREATE INDEX IF NOT EXISTS idx_re_offers_team ON real_estate_offers(team_id);
CREATE INDEX IF NOT EXISTS idx_re_offers_property ON real_estate_offers(property_id);
CREATE TABLE IF NOT EXISTS real_estate_transactions (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        team_id UUID,
        created_by UUID NOT NULL,
        property_id UUID,
        buyer_lead_id UUID,
        agent_id UUID,
        deal_value NUMERIC(14,2),
        stage TEXT NOT NULL DEFAULT 'under_contract',
        progress INTEGER NOT NULL DEFAULT 0,
        closing_date DATE,
        status TEXT NOT NULL DEFAULT 'active',
        notes TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
CREATE INDEX IF NOT EXISTS idx_re_transactions_team ON real_estate_transactions(team_id);
CREATE INDEX IF NOT EXISTS idx_re_transactions_property ON real_estate_transactions(property_id);
CREATE TABLE IF NOT EXISTS real_estate_documents (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        team_id UUID,
        created_by UUID NOT NULL,
        property_id UUID,
        title TEXT NOT NULL,
        doc_type TEXT,
        status TEXT NOT NULL DEFAULT 'pending',
        signed_count INTEGER NOT NULL DEFAULT 0,
        signer_count INTEGER NOT NULL DEFAULT 0,
        progress INTEGER NOT NULL DEFAULT 0,
        stored_file_id UUID,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
CREATE INDEX IF NOT EXISTS idx_re_documents_team ON real_estate_documents(team_id);
CREATE INDEX IF NOT EXISTS idx_re_documents_property ON real_estate_documents(property_id);
CREATE TABLE IF NOT EXISTS real_estate_commissions (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        team_id UUID,
        created_by UUID NOT NULL,
        property_id UUID,
        agent_id UUID,
        client_lead_id UUID,
        total_commission NUMERIC(14,2) NOT NULL DEFAULT 0,
        agent_split_pct NUMERIC(5,2) NOT NULL DEFAULT 50,
        brokerage_split_pct NUMERIC(5,2) NOT NULL DEFAULT 50,
        pending_payout NUMERIC(14,2) NOT NULL DEFAULT 0,
        paid_amount NUMERIC(14,2) NOT NULL DEFAULT 0,
        payout_date DATE,
        status TEXT NOT NULL DEFAULT 'pending',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
CREATE INDEX IF NOT EXISTS idx_re_commissions_team ON real_estate_commissions(team_id);
CREATE INDEX IF NOT EXISTS idx_re_commissions_property ON real_estate_commissions(property_id);
ALTER TABLE real_estate_showings ADD COLUMN IF NOT EXISTS workspace_instance_id uuid;
ALTER TABLE real_estate_showings ADD CONSTRAINT real_estate_showings_scope_fk FOREIGN KEY (team_id,workspace_instance_id) REFERENCES workspace_entitlements(team_id,id) NOT VALID;
CREATE INDEX IF NOT EXISTS real_estate_showings_scope_idx ON real_estate_showings(team_id,workspace_instance_id);
UPDATE real_estate_showings r SET workspace_instance_id=e.id FROM workspace_entitlements e WHERE r.team_id=e.team_id AND r.workspace_instance_id IS NULL AND e.status='active' AND NOT EXISTS (SELECT 1 FROM workspace_entitlements x WHERE x.team_id=e.team_id AND x.id<>e.id);
ALTER TABLE real_estate_offers ADD COLUMN IF NOT EXISTS workspace_instance_id uuid;
ALTER TABLE real_estate_offers ADD CONSTRAINT real_estate_offers_scope_fk FOREIGN KEY (team_id,workspace_instance_id) REFERENCES workspace_entitlements(team_id,id) NOT VALID;
CREATE INDEX IF NOT EXISTS real_estate_offers_scope_idx ON real_estate_offers(team_id,workspace_instance_id);
UPDATE real_estate_offers r SET workspace_instance_id=e.id FROM workspace_entitlements e WHERE r.team_id=e.team_id AND r.workspace_instance_id IS NULL AND e.status='active' AND NOT EXISTS (SELECT 1 FROM workspace_entitlements x WHERE x.team_id=e.team_id AND x.id<>e.id);
ALTER TABLE real_estate_transactions ADD COLUMN IF NOT EXISTS workspace_instance_id uuid;
ALTER TABLE real_estate_transactions ADD CONSTRAINT real_estate_transactions_scope_fk FOREIGN KEY (team_id,workspace_instance_id) REFERENCES workspace_entitlements(team_id,id) NOT VALID;
CREATE INDEX IF NOT EXISTS real_estate_transactions_scope_idx ON real_estate_transactions(team_id,workspace_instance_id);
UPDATE real_estate_transactions r SET workspace_instance_id=e.id FROM workspace_entitlements e WHERE r.team_id=e.team_id AND r.workspace_instance_id IS NULL AND e.status='active' AND NOT EXISTS (SELECT 1 FROM workspace_entitlements x WHERE x.team_id=e.team_id AND x.id<>e.id);
ALTER TABLE real_estate_documents ADD COLUMN IF NOT EXISTS workspace_instance_id uuid;
ALTER TABLE real_estate_documents ADD CONSTRAINT real_estate_documents_scope_fk FOREIGN KEY (team_id,workspace_instance_id) REFERENCES workspace_entitlements(team_id,id) NOT VALID;
CREATE INDEX IF NOT EXISTS real_estate_documents_scope_idx ON real_estate_documents(team_id,workspace_instance_id);
UPDATE real_estate_documents r SET workspace_instance_id=e.id FROM workspace_entitlements e WHERE r.team_id=e.team_id AND r.workspace_instance_id IS NULL AND e.status='active' AND NOT EXISTS (SELECT 1 FROM workspace_entitlements x WHERE x.team_id=e.team_id AND x.id<>e.id);
ALTER TABLE real_estate_commissions ADD COLUMN IF NOT EXISTS workspace_instance_id uuid;
ALTER TABLE real_estate_commissions ADD CONSTRAINT real_estate_commissions_scope_fk FOREIGN KEY (team_id,workspace_instance_id) REFERENCES workspace_entitlements(team_id,id) NOT VALID;
CREATE INDEX IF NOT EXISTS real_estate_commissions_scope_idx ON real_estate_commissions(team_id,workspace_instance_id);
UPDATE real_estate_commissions r SET workspace_instance_id=e.id FROM workspace_entitlements e WHERE r.team_id=e.team_id AND r.workspace_instance_id IS NULL AND e.status='active' AND NOT EXISTS (SELECT 1 FROM workspace_entitlements x WHERE x.team_id=e.team_id AND x.id<>e.id);
COMMIT;
