-- Akquise: Interesse-Signal je Verwaltung
-- 1) Einzelne Öffnungen/Klicks der Akquise-Mail (automatische von Scannern/Apple-Vorabladen markiert)
create table if not exists public.akquise_mail_ereignisse (
  id uuid primary key default gen_random_uuid(),
  verwaltung_id uuid not null references public.akquise_verwaltungen (id) on delete cascade,
  email_log_id uuid references public.email_log (id) on delete set null,
  typ text not null check (typ in ('oeffnung', 'klick')),
  zeit timestamptz not null,
  sekunden_nach_zustellung int,
  automatisch boolean not null default false,
  geraet text,           -- gekürzter User-Agent (nur Klicks liefern ihn)
  netz text,             -- IP gekürzt auf die ersten zwei Blöcke (Unterscheidung Büro/Handy, keine volle IP)
  link text,
  created_at timestamptz not null default now()
);
create index if not exists akquise_mail_ereignisse_verwaltung_idx on public.akquise_mail_ereignisse (verwaltung_id, zeit);
alter table public.akquise_mail_ereignisse enable row level security;

-- 2) Website-Besuche über den persönlichen Link in der Mail (?t=<web_token>)
create table if not exists public.akquise_web_besuche (
  id uuid primary key default gen_random_uuid(),
  verwaltung_id uuid not null references public.akquise_verwaltungen (id) on delete cascade,
  beginn timestamptz not null default now(),
  zuletzt timestamptz not null default now(),
  sekunden int not null default 0,       -- nur mit Statistik-Einwilligung
  scroll_max int not null default 0,     -- Prozent, nur mit Einwilligung
  abschnitte text[] not null default '{}',
  seiten text[] not null default '{}',
  mit_einwilligung boolean not null default false
);
create index if not exists akquise_web_besuche_verwaltung_idx on public.akquise_web_besuche (verwaltung_id, beginn);
alter table public.akquise_web_besuche enable row level security;

-- 3) Verdichtete Werte direkt an der Zeile (Liste, Filter „Interesse“)
alter table public.akquise_verwaltungen
  add column if not exists web_token text unique,
  add column if not exists mail_echte_oeffnungen int not null default 0,
  add column if not exists mail_auto_oeffnungen int not null default 0,
  add column if not exists mail_oeffnung_tage int not null default 0,
  add column if not exists mail_echte_klicks int not null default 0,
  add column if not exists mail_netze int not null default 0,
  add column if not exists web_besuche int not null default 0,
  add column if not exists web_sekunden int not null default 0,
  add column if not exists web_scroll_max int not null default 0,
  add column if not exists web_abschnitte text[] not null default '{}',
  add column if not exists web_zuletzt timestamptz,
  add column if not exists interesse_zuletzt timestamptz;
