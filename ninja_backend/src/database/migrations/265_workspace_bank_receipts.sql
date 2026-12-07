CREATE TABLE IF NOT EXISTS workspace_bank_receipts (
 transfer_id uuid PRIMARY KEY REFERENCES cortexa_ec_bank_transfers(id),
 uploaded_by uuid NOT NULL REFERENCES users(id),
 mime_type text NOT NULL CHECK (mime_type IN ('application/pdf','image/png','image/jpeg')),
 receipt_data bytea NOT NULL CHECK (octet_length(receipt_data) BETWEEN 1 AND 5242880),
 uploaded_at timestamptz NOT NULL DEFAULT now()
);
