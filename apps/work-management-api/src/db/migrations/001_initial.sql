CREATE TABLE employees (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_number VARCHAR(64) NOT NULL UNIQUE,
  first_name VARCHAR(100) NOT NULL,
  last_name VARCHAR(100) NOT NULL,
  email VARCHAR(320) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT employees_employee_number_not_blank CHECK (btrim(employee_number) <> ''),
  CONSTRAINT employees_first_name_not_blank CHECK (btrim(first_name) <> ''),
  CONSTRAINT employees_last_name_not_blank CHECK (btrim(last_name) <> ''),
  CONSTRAINT employees_email_not_blank CHECK (btrim(email) <> '')
);

CREATE UNIQUE INDEX employees_email_lower_unique ON employees (lower(email));

CREATE TABLE assets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  asset_tag VARCHAR(64) NOT NULL UNIQUE,
  name VARCHAR(120) NOT NULL,
  category VARCHAR(80) NOT NULL,
  serial_number VARCHAR(120),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT assets_asset_tag_not_blank CHECK (btrim(asset_tag) <> ''),
  CONSTRAINT assets_name_not_blank CHECK (btrim(name) <> ''),
  CONSTRAINT assets_category_not_blank CHECK (btrim(category) <> '')
);

CREATE UNIQUE INDEX assets_serial_number_unique
  ON assets (serial_number)
  WHERE serial_number IS NOT NULL;

CREATE TABLE asset_allocations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  asset_id UUID NOT NULL REFERENCES assets (id),
  employee_id UUID NOT NULL REFERENCES employees (id),
  allocated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  returned_at TIMESTAMPTZ,
  CONSTRAINT asset_allocations_return_after_allocate
    CHECK (returned_at IS NULL OR returned_at >= allocated_at)
);

CREATE UNIQUE INDEX asset_allocations_one_active_per_asset
  ON asset_allocations (asset_id)
  WHERE returned_at IS NULL;

CREATE INDEX asset_allocations_employee_active
  ON asset_allocations (employee_id, allocated_at DESC)
  WHERE returned_at IS NULL;

CREATE INDEX asset_allocations_asset_history
  ON asset_allocations (asset_id, allocated_at DESC);

CREATE TABLE audit_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_type VARCHAR(80) NOT NULL,
  entity_type VARCHAR(80) NOT NULL,
  entity_id UUID NOT NULL,
  actor_type VARCHAR(40) NOT NULL DEFAULT 'anonymous',
  actor_id UUID,
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX audit_events_entity_history
  ON audit_events (entity_type, entity_id, created_at DESC);
