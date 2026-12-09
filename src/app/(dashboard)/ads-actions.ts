'use server'

import { createClient } from '@/lib/supabase-server'
import { ladeMetaAdsSnapshot, type AdsSnapshot, type AdsZeitraum } from '@/lib/dashboard/meta-ads'

export async function ladeMetaAds(zeitraum: AdsZeitraum): Promise<AdsSnapshot> {
  const supabase = createClient()
  const { data: auth } = await supabase.auth.getUser()
  if (!auth.user) return { ok: false, grund: 'fehler', message: 'Nicht angemeldet.' }
  const z: AdsZeitraum = zeitraum === '7' || zeitraum === '30' ? zeitraum : 'gesamt'
  return ladeMetaAdsSnapshot(z)
}
