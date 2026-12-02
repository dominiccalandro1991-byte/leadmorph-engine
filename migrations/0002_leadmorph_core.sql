-- LeadMorph Engine core schema (idempotent for Neon Postgres & PGLite).

create table if not exists users (
  id text primary key,
  email text,
  name text,
  tier text not null default 'free',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists credit_balances (
  user_id text primary key,
  credits integer not null default 120 check (credits >= 0),
  lifetime_granted integer not null default 120,
  lifetime_spent integer not null default 0,
  credits_saved_local integer not null default 0,
  updated_at timestamptz not null default now()
);

create table if not exists credit_ledger (
  id text primary key,
  user_id text not null,
  kind text not null check (kind in ('grant', 'purchase', 'morph', 'refund')),
  delta integer not null,
  balance_after integer not null,
  note text not null,
  batch_id text,
  stripe_event_id text,
  created_at timestamptz not null default now()
);

create index if not exists credit_ledger_user_created_idx
  on credit_ledger (user_id, created_at desc);

create table if not exists stripe_events (
  stripe_event_id text primary key,
  event_type text not null,
  user_id text,
  pack_id text,
  credits_added integer not null default 0,
  processed_at timestamptz not null default now()
);

create table if not exists lead_batches (
  id text primary key,
  user_id text not null,
  source_name text not null,
  preset text not null default 'standard',
  total_rows integer not null default 0,
  kept_rows integer not null default 0,
  duplicate_rows integer not null default 0,
  low_fit_rows integer not null default 0,
  credits_saved_est integer not null default 0,
  min_morph_score integer not null default 45,
  created_at timestamptz not null default now()
);

create index if not exists lead_batches_user_created_idx
  on lead_batches (user_id, created_at desc);

create table if not exists leads (
  id text not null,
  user_id text not null,
  batch_id text not null references lead_batches (id) on delete cascade,
  canonical_key text not null,
  full_name text not null,
  first_name text not null default '',
  last_name text not null default '',
  title text not null default '',
  company text not null default '',
  email text not null default '',
  phone text not null default '',
  linkedin text not null default '',
  domain text not null default '',
  industry text not null default '',
  location text not null default '',
  notes text not null default '',
  x_url text not null default '',
  votes integer not null default 0,
  topic text not null default '',
  morph_score integer not null default 0,
  persona text not null default 'Unknown',
  company_tier text not null default 'unknown',
  signals_json jsonb not null,
  status text not null default 'ingested' check (status in ('ingested', 'morphed', 'filtered_duplicate', 'filtered_low_fit')),
  filter_reason text,
  enrichment_json jsonb,
  copy_json jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, batch_id, id)
);

create index if not exists leads_user_batch_idx
  on leads (user_id, batch_id, morph_score desc);

create index if not exists leads_user_canonical_idx
  on leads (user_id, canonical_key);
