'use server'

import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase-server'
import { logDbError } from '@/lib/errors/log-db-error'
import type { ProfilPlattform } from '@/lib/marke'
import { MARKE } from '@/lib/marke'
import {
  SOCIAL_KENNZAHLEN_KEY,
  parseSocialGespeichert,
  socialProfileZeilen,
  type SocialProfilZeile,
  type SocialWerte,
} from '@/lib/dashboard/social'

async function laden() {
  const supabase = createClient()
  const { data, error } = await supabase.from('einstellungen').select('value').eq('key', SOCIAL_KENNZAHLEN_KEY).maybeSingle()
  if (error) logDbError('dashboard/social-actions:laden', error)
  return { supabase, gespeichert: parseSocialGespeichert(data?.value ?? null) }
}

export async function ladeSocialProfile(): Promise<{ ok: true; zeilen: SocialProfilZeile[] } | { ok: false; message: string }> {
  const { supabase, gespeichert } = await laden()
  const { data: auth } = await supabase.auth.getUser()
  if (!auth.user) return { ok: false, message: 'Nicht angemeldet.' }
  const { zeilen, geaendert } = await socialProfileZeilen(gespeichert)
  if (geaendert) {
    const { error } = await supabase
      .from('einstellungen')
      .upsert({ key: SOCIAL_KENNZAHLEN_KEY, value: JSON.stringify(gespeichert), updated_at: new Date().toISOString() }, { onConflict: 'key' })
    if (error) logDbError('dashboard/social-actions:stand', error)
  }
  return { ok: true, zeilen }
}

function zahl(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null
  const n = Number(String(v).replace(/\./g, '').replace(',', '.'))
  return Number.isFinite(n) && n >= 0 ? Math.round(n) : null
}

/** Neue Werte eintragen: bisheriger Stand wird „vorher“ (für die Veränderung). */
export async function speichereSocialKennzahlen(
  plattform: ProfilPlattform,
  werte: { follower: string; beitraege: string; reichweite: string }
): Promise<{ ok: true } | { ok: false; message: string }> {
  if (!MARKE.profile.some((p) => p.plattform === plattform)) return { ok: false, message: 'Unbekanntes Profil.' }
  const { supabase, gespeichert } = await laden()
  const { data: auth } = await supabase.auth.getUser()
  if (!auth.user) return { ok: false, message: 'Nicht angemeldet.' }
  const neu: SocialWerte = {
    follower: zahl(werte.follower),
    beitraege: zahl(werte.beitraege),
    reichweite: zahl(werte.reichweite),
    stand: new Date().toISOString().slice(0, 10),
  }
  const alt = gespeichert[plattform]?.aktuell ?? null
  // Am selben Tag erneut gespeichert: „vorher“ bleibt der Stand davor
  const vorher = alt && alt.stand === neu.stand ? (gespeichert[plattform]?.vorher ?? null) : alt
  gespeichert[plattform] = { aktuell: neu, vorher }
  const { error } = await supabase
    .from('einstellungen')
    .upsert({ key: SOCIAL_KENNZAHLEN_KEY, value: JSON.stringify(gespeichert), updated_at: new Date().toISOString() }, { onConflict: 'key' })
  if (error) {
    logDbError('dashboard/social-actions:speichern', error)
    return { ok: false, message: 'Speichern hat nicht geklappt. Bitte erneut versuchen.' }
  }
  revalidatePath('/')
  return { ok: true }
}
