-- Website-„Besuche“ von Mail-Scannern (rufen kurz nach der Zustellung alle Links auf) markieren
alter table public.akquise_web_besuche add column if not exists automatisch boolean not null default false;
