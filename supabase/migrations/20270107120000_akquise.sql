-- Servus TEO: Akquise-Liste der Hausverwaltungen (ersetzt die Excel „Akquise-Verwaltungen“).
-- Zugriff nur über Server-Actions mit Staff-Gate (Service-Role) → RLS an, keine Policies.

create table if not exists public.akquise_verwaltungen (
  id uuid primary key default gen_random_uuid (),
  nr int,
  welle text not null default 'offen', -- '1' | 'spaeter' | 'offen' | 'nein'
  firma text not null,
  name_google text,
  strasse text,
  plz text,
  ort text,
  anschrift text,
  telefon text,
  website text,
  email text,
  email_quelle text,
  email_alternativen text[],
  instagram text,
  facebook text,
  linkedin text,
  ansprechpartner text,
  impressum_url text,
  typ text, -- 'verwaltung' | 'verwaltung_makler' | 'unklar' | 'makler' | 'weg' | 'sonstiges'
  typ_grund text,
  google_kategorie text,
  gefunden_ueber text,
  bewertung numeric,
  bewertungen_anzahl int,
  maps_url text,
  place_id text unique,
  groesse text, -- 'klein' | 'mittel' | 'gross' | null
  groesse_geschaetzt boolean not null default false,
  stand text not null default 'offen', -- offen | angeschrieben | im_gespraech | termin | kunde | kein_interesse
  ergebnis text,
  notiz text,
  hinweis text,
  brief_am date,
  mail_am date,
  anrufe int not null default 0,
  zuletzt_angerufen_am timestamptz,
  wiedervorlage date,
  kunde_id uuid references public.kunden (id) on delete set null,
  created_at timestamptz not null default now (),
  updated_at timestamptz not null default now ()
);

create index if not exists akquise_verwaltungen_stand_idx on public.akquise_verwaltungen (stand);
create index if not exists akquise_verwaltungen_welle_idx on public.akquise_verwaltungen (welle);
create index if not exists akquise_verwaltungen_wv_idx on public.akquise_verwaltungen (wiedervorlage);

create table if not exists public.akquise_aktivitaeten (
  id uuid primary key default gen_random_uuid (),
  verwaltung_id uuid not null references public.akquise_verwaltungen (id) on delete cascade,
  art text not null, -- brief | mail | anruf | notiz | stand
  ergebnis text,
  notiz text,
  email_log_id uuid references public.email_log (id) on delete set null,
  erstellt_von uuid,
  erstellt_von_name text,
  created_at timestamptz not null default now ()
);

create index if not exists akquise_aktivitaeten_verwaltung_idx on public.akquise_aktivitaeten (verwaltung_id, created_at desc);

alter table public.akquise_verwaltungen enable row level security;
alter table public.akquise_aktivitaeten enable row level security;

-- Mail-Vorlagen für die Akquise (kontext_typ 'akquise'); nur anlegen, wenn noch keine da sind
insert into public.kommunikation_mail_vorlagen (name, kontext_typ, betreff, body_text, sort_order)
select v.name, 'akquise', v.betreff, v.body, v.sort
from (
  values
    (
      'Erstkontakt',
      'Instandhaltung für Ihre Objekte – Servus TEO',
      '<p>wir sind Servus TEO, ein Handwerksservice aus München für Hausverwaltungen, WEGs und Bestandshalter.</p><p>Sie geben einen Schaden einmal an uns weiter, um alles Weitere kümmern wir uns: Termin mit dem Mieter, passender Handwerker, Angebot, Ausführung und Abnahme. Sie sehen jeden Schritt und bekommen eine Rechnung, die zum Auftrag passt.</p><p>Gern stellen wir uns in einem kurzen Gespräch vor oder sehen uns eines Ihrer Objekte kostenlos an. Passt Ihnen dafür ein Termin in den nächsten Wochen?</p>',
      1
    ),
    (
      'Nachfassen nach Brief',
      'Unser Brief an {firma} – kurze Nachfrage',
      '<p>vor einigen Tagen haben wir Ihnen per Post geschrieben, wie Servus TEO Hausverwaltungen bei Reparaturen und Instandhaltung entlastet.</p><p>Darf ich Sie dazu kurz anrufen, oder sollen wir uns gleich eines Ihrer Objekte kostenlos ansehen?</p>',
      2
    ),
    (
      'Nach Telefonat',
      'Unser Gespräch – Servus TEO',
      '<p>vielen Dank für das freundliche Gespräch. Wie besprochen sende ich Ihnen hier unsere Kontaktdaten.</p><p>Schäden und Aufträge können Sie uns jederzeit per Mail an info@servus-teo.de oder telefonisch unter 089 80929405 geben – wir melden uns am selben Tag.</p>',
      3
    )
) as v (name, betreff, body, sort)
where not exists (select 1 from public.kommunikation_mail_vorlagen where kontext_typ = 'akquise');

comment on table public.akquise_verwaltungen is 'Servus TEO Akquise: Hausverwaltungen (Import aus Excel + Website-Anreicherung)';
