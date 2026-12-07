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
 * Facebook/Instagram automatisch, wenn META_GRAPH_TOKEN (Systembenutzer- oder Seiten-Token) und META_PAGE_ID gesetzt sind.
 * Jeder Wert einzeln: was Meta nicht liefert, bleibt leer (dann gelten die eingetragenen Werte).
 */
async function metaWerte(): Promise<Partial<Record<'facebook' | 'instagram', SocialWerte>>> {
  const basisToken = process.env.META_GRAPH_TOKEN?.trim()
  const pageId = process.env.META_PAGE_ID?.trim()
  if (!basisToken || !pageId) return {}
  const heute = new Date().toISOString().slice(0, 10)
  const get = async (pfad: string, token: string) => {
    const r = await fetch(`https://graph.facebook.com/v21.0/${pfad}${pfad.includes('?') ? '&' : '?'}access_token=${encodeURIComponent(token)}`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(4000),
    })
    if (!r.ok) throw new Error(`Meta ${r.status}`)
    return (await r.json()) as Record<string, unknown>
  }
  const versuch = async <T,>(f: () => Promise<T>): Promise<T | null> => {
    try {
      return await f()
    } catch (e) {
      console.error('[social] Meta-Abruf', e)
      return null
    }
  }
  const out: Partial<Record<'facebook' | 'instagram', SocialWerte>> = {}
  // Systembenutzer-Token → Seiten-Token der Seite holen; ist es schon ein Seiten-Token, bleibt es.
  const seitenToken = (await versuch(async () => String((await get(`${pageId}?fields=access_token`, basisToken)).access_token || ''))) || basisToken
  const seite = await versuch(() => get(`${pageId}?fields=followers_count,fan_count,instagram_business_account`, seitenToken))
  if (!seite) return out
  const posts = await versuch(async () => {
    const r = await get(`${pageId}/published_posts?limit=0&summary=total_count`, seitenToken)
    return Number((r.summary as { total_count?: number } | undefined)?.total_count)
  })
  out.facebook = {
    follower: Number(seite.followers_count ?? seite.fan_count) || 0,
    beitraege: posts != null && Number.isFinite(posts) ? posts : null,
    reichweite: null,
    stand: heute,
  }
  const ig = (seite.instagram_business_account as { id?: string } | undefined)?.id
  if (ig) {
    const konto = await versuch(() => get(`${ig}?fields=followers_count,media_count`, seitenToken))
    if (konto) {
      const bis = Math.floor(Date.now() / 1000)
      const reichweite = await versuch(async () => {
        const r = await get(`${ig}/insights?metric=reach&period=day&metric_type=total_value&since=${bis - 28 * 86400}&until=${bis}`, seitenToken)
        const d = (r.data as Array<{ total_value?: { value?: number } }> | undefined)?.[0]
        return d?.total_value?.value ?? null
      })
      out.instagram = {
        follower: Number(konto.followers_count) || 0,
        beitraege: Number(konto.media_count) || 0,
        reichweite: reichweite ?? null,
        stand: heute,
      }
    }
  }
  return out
}

/**
 * Zeilen fürs Dashboard. Automatische Werte (Meta) werden einmal pro Tag als Stand in `gespeichert`
 * übernommen (der vorige Stand wird „vorher“) – `geaendert` sagt, ob gespeichert werden soll.
 * Leere automatische Felder (z. B. Reichweite) nimmt der zuletzt eingetragene Wert ein.
 */
export async function socialProfileZeilen(gespeichert: SocialGespeichert): Promise<{ zeilen: SocialProfilZeile[]; geaendert: boolean }> {
  const meta = await metaWerte()
  let geaendert = false
  const zeilen = MARKE.profile.map((p): SocialProfilZeile => {
    const g = gespeichert[p.plattform]
    const auto = p.plattform === 'facebook' || p.plattform === 'instagram' ? meta[p.plattform] : undefined
    if (auto) {
      const alt = g?.aktuell ?? null
      const aktuell: SocialWerte = {
        follower: auto.follower ?? alt?.follower ?? null,
        beitraege: auto.beitraege ?? alt?.beitraege ?? null,
        reichweite: auto.reichweite ?? alt?.reichweite ?? null,
        stand: auto.stand,
      }
      const vorher = alt && alt.stand === aktuell.stand ? (g?.vorher ?? null) : alt
      if (JSON.stringify(alt) !== JSON.stringify(aktuell)) {
        gespeichert[p.plattform] = { aktuell, vorher }
        geaendert = true
      }
      return { plattform: p.plattform, url: p.url, handle: p.handle, aktuell, vorher, quelle: 'automatisch' }
    }
    return {
      plattform: p.plattform,
      url: p.url,
      handle: p.handle,
      aktuell: g?.aktuell ?? null,
      vorher: g?.vorher ?? null,
      quelle: 'manuell',
    }
  })
  return { zeilen, geaendert }
}
