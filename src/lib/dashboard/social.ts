import { MARKE, type ProfilPlattform } from '@/lib/marke'

/** Gepflegte Kennzahlen je Profil (Key „social_kennzahlen“ in der Tabelle einstellungen, JSON). */
export const SOCIAL_KENNZAHLEN_KEY = 'social_kennzahlen'

export type SocialWerte = {
  follower: number | null
  beitraege: number | null
  /** Reichweite bzw. Impressionen der letzten 28 Tage */
  reichweite: number | null
  /** ISO-Datum (YYYY-MM-DD) */
  stand: string
}

export type SocialGespeichert = Partial<Record<ProfilPlattform, { aktuell: SocialWerte; vorher?: SocialWerte | null }>>

export type SocialProfilZeile = {
  plattform: ProfilPlattform
  url: string
  handle: string
  aktuell: SocialWerte | null
  vorher: SocialWerte | null
  quelle: 'manuell' | 'automatisch'
}

export function parseSocialGespeichert(raw: string | null | undefined): SocialGespeichert {
  if (!raw?.trim()) return {}
  try {
    const j = JSON.parse(raw) as unknown
    return j && typeof j === 'object' ? (j as SocialGespeichert) : {}
  } catch {
    return {}
  }
}

/**
 * Facebook/Instagram automatisch, wenn META_GRAPH_TOKEN (Seiten-Token) und META_PAGE_ID gesetzt sind.
 * Fehler oder fehlender Zugang → null (dann gelten die eingetragenen Werte).
 */
async function metaWerte(): Promise<Partial<Record<'facebook' | 'instagram', SocialWerte>>> {
  const token = process.env.META_GRAPH_TOKEN?.trim()
  const pageId = process.env.META_PAGE_ID?.trim()
  if (!token || !pageId) return {}
  const heute = new Date().toISOString().slice(0, 10)
  const get = async (pfad: string) => {
    const r = await fetch(`https://graph.facebook.com/v21.0/${pfad}${pfad.includes('?') ? '&' : '?'}access_token=${encodeURIComponent(token)}`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(4000),
    })
    if (!r.ok) throw new Error(`Meta ${r.status}`)
    return (await r.json()) as Record<string, unknown>
  }
  const out: Partial<Record<'facebook' | 'instagram', SocialWerte>> = {}
  try {
    const seite = await get(`${pageId}?fields=followers_count,fan_count,instagram_business_account`)
    out.facebook = {
      follower: Number(seite.followers_count ?? seite.fan_count) || 0,
      beitraege: null,
      reichweite: null,
      stand: heute,
    }
    const ig = (seite.instagram_business_account as { id?: string } | undefined)?.id
    if (ig) {
      const konto = await get(`${ig}?fields=followers_count,media_count`)
      out.instagram = {
        follower: Number(konto.followers_count) || 0,
        beitraege: Number(konto.media_count) || 0,
        reichweite: null,
        stand: heute,
      }
    }
  } catch (e) {
    console.error('[social] Meta-Abruf', e)
  }
  return out
}

export async function socialProfileZeilen(gespeichert: SocialGespeichert): Promise<SocialProfilZeile[]> {
  const meta = await metaWerte()
  return MARKE.profile.map((p) => {
    const g = gespeichert[p.plattform]
    const auto = p.plattform === 'facebook' || p.plattform === 'instagram' ? meta[p.plattform] : undefined
    return {
      plattform: p.plattform,
      url: p.url,
      handle: p.handle,
      aktuell: auto ?? g?.aktuell ?? null,
      vorher: auto ? (g?.aktuell ?? null) : (g?.vorher ?? null),
      quelle: auto ? 'automatisch' : 'manuell',
    }
  })
}
