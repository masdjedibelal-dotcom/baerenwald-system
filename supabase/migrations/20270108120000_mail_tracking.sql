-- Mail-Tracking über Resend-Webhooks: Zustellung, Öffnen, Klick, Bounce, Spam
alter table public.email_log
  add column if not exists zugestellt_am timestamptz,
  add column if not exists geoeffnet_am timestamptz,
  add column if not exists oeffnungen int not null default 0,
  add column if not exists geklickt_am timestamptz,
  add column if not exists klicks int not null default 0,
  add column if not exists unzustellbar_am timestamptz,
  add column if not exists spam_am timestamptz,
  add column if not exists zustell_info text;

create index if not exists email_log_resend_id_idx on public.email_log (resend_id);

-- Akquise: Stand der letzten Mail direkt an der Zeile (für Liste und Zählung)
alter table public.akquise_verwaltungen
  add column if not exists mail_email_log_id uuid references public.email_log (id) on delete set null,
  add column if not exists mail_status text, -- gesendet | zugestellt | geoeffnet | geklickt | verzoegert | unzustellbar | spam
  add column if not exists mail_oeffnungen int not null default 0,
  add column if not exists mail_klicks int not null default 0;

create index if not exists akquise_verwaltungen_mail_log_idx on public.akquise_verwaltungen (mail_email_log_id);
