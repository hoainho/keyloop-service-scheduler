CREATE TABLE public.idempotency_keys (
  dealership_id uuid NOT NULL REFERENCES public.dealerships(id) ON DELETE RESTRICT,
  subject_id text NOT NULL,
  operation text NOT NULL,
  key text NOT NULL CHECK (length(key) BETWEEN 1 AND 128 AND key COLLATE "C" !~ '[^ -~]'),
  fingerprint text NOT NULL CHECK (fingerprint ~ '^[0-9a-f]{64}$'),
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  expires_at timestamptz NOT NULL DEFAULT statement_timestamp() + interval '24 hours',
  response jsonb,
  location text,
  PRIMARY KEY (dealership_id, subject_id, operation, key),
  CHECK (expires_at = created_at + interval '24 hours'),
  CHECK ((response IS NULL) = (location IS NULL))
);
CREATE INDEX idempotency_expiry_idx ON public.idempotency_keys (expires_at);
