-- Welche Vorlage für die Akquise-Mail benutzt wurde (für die Auswertung je Vorlage)
alter table public.akquise_verwaltungen
  add column if not exists mail_vorlage_id uuid,
  add column if not exists mail_vorlage_name text;

-- Bisherige Mails über den Betreff zuordnen
update public.akquise_verwaltungen a
   set mail_vorlage_id = v.id, mail_vorlage_name = v.name
  from public.email_log l, public.kommunikation_mail_vorlagen v
 where l.id = a.mail_email_log_id and a.mail_vorlage_id is null
   and l.betreff = v.betreff and v.kontext_typ = 'akquise';
