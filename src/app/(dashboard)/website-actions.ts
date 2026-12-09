'use server'

import { createClient } from '@/lib/supabase-server'
import { fetchPostHogWebsiteDetails, type WebsiteDetails } from '@/lib/ki-hub/sources/posthog'

export async function ladeWebsiteDetails(tage: number): Promise<{ ok: true; daten: WebsiteDetails } | { ok: false; message: string }> {
  const supabase = createClient()
  const { data: auth } = await supabase.auth.getUser()
  if (!auth.user) return { ok: false, message: 'Nicht angemeldet.' }
  const r = await fetchPostHogWebsiteDetails([7, 30, 90].includes(tage) ? tage : 30)
  if (!r.ok) {
    console.error('[website-details]', r.error)
    return { ok: false, message: 'Website-Daten konnten gerade nicht geladen werden.' }
  }
  return r
}
