BEGIN;
-- A deployment binds an exact public Origin to an active workspace. No public
-- endpoint accepts an admin/user/team/workspace ID. Keep mappings server-side.
CREATE TABLE IF NOT EXISTS public_website_sites (
  origin text PRIMARY KEY CHECK (origin ~ '^https?://[^/]+$'),
  team_id uuid NOT NULL,
  workspace_instance_id uuid NOT NULL,
  owner_id uuid NOT NULL REFERENCES users(id),
  enabled boolean NOT NULL DEFAULT false,
  cortexa_product_help boolean NOT NULL DEFAULT false,
  sales_email text, setup_email text, website_email text, support_email text,
  reply_domain text,
  booking_stage text NOT NULL DEFAULT 'qualified' CHECK (booking_stage IN ('new','qualified','proposal','negotiation','won','lost')),
  FOREIGN KEY (team_id,workspace_instance_id) REFERENCES workspace_entitlements(team_id,id)
);
CREATE TABLE IF NOT EXISTS public_website_threads (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  team_id uuid NOT NULL,
  workspace_instance_id uuid NOT NULL,
  origin text NOT NULL REFERENCES public_website_sites(origin),
  visitor_token_hash text NOT NULL,
  reply_token uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE,
  source text NOT NULL CHECK (source IN ('website','contact','help_center')),
  request_type text CHECK (request_type IN ('sales','setup','website','support')),
  name text, email text, description text, website_url text, steps_tried text,
  lead_id uuid REFERENCES leads(id) ON DELETE SET NULL,
  deal_id uuid REFERENCES deals(id) ON DELETE SET NULL,
  appointment_id uuid REFERENCES appointments(id) ON DELETE SET NULL,
  verified_contact_id uuid REFERENCES contacts(id) ON DELETE SET NULL,
  verification_note text, verified_by uuid REFERENCES users(id), verified_at timestamptz,
  owner_type text NOT NULL DEFAULT 'ai' CHECK (owner_type IN ('ai','human')),
  summary text, next_action text,
  offered_slots jsonb NOT NULL DEFAULT '[]',
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (origin,visitor_token_hash),
  FOREIGN KEY (team_id,workspace_instance_id) REFERENCES workspace_entitlements(team_id,id)
);
CREATE INDEX IF NOT EXISTS public_website_threads_scope ON public_website_threads(team_id,workspace_instance_id,updated_at DESC);
CREATE TABLE IF NOT EXISTS public_website_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  thread_id uuid NOT NULL REFERENCES public_website_threads(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('visitor','assistant','staff','system')),
  body text NOT NULL,
  links jsonb NOT NULL DEFAULT '[]',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS public_website_messages_thread ON public_website_messages(thread_id,created_at,id);
CREATE TABLE IF NOT EXISTS public_website_turns (
  thread_id uuid NOT NULL REFERENCES public_website_threads(id) ON DELETE CASCADE,
  request_id uuid NOT NULL, request_hash text NOT NULL,
  response jsonb NOT NULL,
  PRIMARY KEY(thread_id,request_id)
);
-- Dedicated, instance-scoped support records; the legacy cs_tickets APIs are
-- team-only, so do not copy private website tickets into that shared table.
CREATE TABLE IF NOT EXISTS public_website_support_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  thread_id uuid NOT NULL UNIQUE REFERENCES public_website_threads(id) ON DELETE CASCADE,
  team_id uuid NOT NULL, workspace_instance_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'open' CHECK(status IN ('open','resolved')),
  question text NOT NULL, steps_tried text,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY(team_id,workspace_instance_id) REFERENCES workspace_entitlements(team_id,id)
);
-- Website-managed lead identity (only after visitor opts in); same email /
-- workspace uses the native lead/deal, with no cross-tenant lookup.
CREATE TABLE IF NOT EXISTS public_website_lead_links (
  team_id uuid NOT NULL, workspace_instance_id uuid NOT NULL, email text NOT NULL,
  lead_id uuid NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  deal_id uuid NOT NULL REFERENCES deals(id) ON DELETE CASCADE,
  PRIMARY KEY(team_id,workspace_instance_id,email),
  FOREIGN KEY(team_id,workspace_instance_id) REFERENCES workspace_entitlements(team_id,id)
);
CREATE TABLE IF NOT EXISTS public_website_mail_outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  thread_id uuid NOT NULL REFERENCES public_website_threads(id) ON DELETE CASCADE,
  event_key text NOT NULL, recipient text NOT NULL, subject text NOT NULL, body text NOT NULL,
  reply_to text, status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','sending','sent','review')),
  error text, provider_message_id text, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(thread_id,event_key)
);
CREATE TABLE IF NOT EXISTS public_website_inbound_email (
  provider_id text PRIMARY KEY,
  thread_id uuid NOT NULL REFERENCES public_website_threads(id) ON DELETE CASCADE,
  received_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public_website_calendar_sync (
 appointment_id uuid PRIMARY KEY REFERENCES appointments(id) ON DELETE CASCADE,
 thread_id uuid NOT NULL REFERENCES public_website_threads(id) ON DELETE CASCADE,
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','syncing','synced','review')),
 error text, updated_at timestamptz NOT NULL DEFAULT now()
);
COMMIT;
