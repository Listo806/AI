BEGIN;
-- Private internal admin calendar. No entitlement/subscription or customer
-- appointment changes. It is deliberately not part of appointments, CRM,
-- workspace metrics, team Google/SendGrid integrations or booking automation.
CREATE TABLE IF NOT EXISTS internal_calendar_appointments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 500),
  type text NOT NULL DEFAULT 'other' CHECK (type IN ('showing','consultation','call','meeting','other')),
  status text NOT NULL DEFAULT 'confirmed' CHECK (status IN ('pending','confirmed','completed','canceled')),
  location text,
  notes text,
  attendee_name text,
  attendee_email text,
  start_at timestamptz NOT NULL,
  end_at timestamptz NOT NULL CHECK (end_at > start_at),
  timezone text,
  all_day boolean NOT NULL DEFAULT false,
  activity jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(activity)='array'),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS internal_calendar_owner_start_idx ON internal_calendar_appointments(owner_user_id,start_at);
COMMIT;
