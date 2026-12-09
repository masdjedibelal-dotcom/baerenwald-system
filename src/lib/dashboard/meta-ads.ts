import { fetchPostHogMetaErgebnisse } from '@/lib/ki-hub/sources/posthog'

/**
 * Meta-Werbeanzeigen (Marketing API, nur lesen) fürs Dashboard „Ads“.
 * Zugang: META_ADS_TOKEN (Systembenutzer-Token mit `ads_read`), sonst META_GRAPH_TOKEN.
 * Werbekonto: META_AD_ACCOUNT_ID (ohne „act_“).
 */
export type AdsZeitraum = '7' | '30' | 'gesamt'

export type AdsWerte = {
  ausgaben: number
  impressionen: number
  reichweite: number
  frequenz: number | null
  linkKlicks: number
  ctr: number | null
  cpc: number | null
  cpm: number | null
  seitenaufrufe: number
  leads: number
}

export type AdsAnzeige = {
  id: string
  name: string
  status: string
  kampagne: string | null
  bild: string | null
  werte: AdsWerte | null
}

/** Eine Zeile einer Aufschlüsselung (Alter, Geschlecht, Region, Platzierung, Gerät). */
export type AdsTeil = { label: string; ausgaben: number; reichweite: number; impressionen: number; linkKlicks: number }

export type AdsAufschluesselung = { titel: string; zeilen: AdsTeil[] }

/** Ergebnis auf der Website je Anzeige (PostHog, utm_content). */
export type AdsWebErgebnis = { anzeige: string; besucher: number; gestartet: number; anfragen: number }

export type AdsSnapshot =
  | {
      ok: true
      konto: string
      waehrung: string
      zeitraum: AdsZeitraum
      gesamt: AdsWerte | null
      anzeigen: AdsAnzeige[]
      aufschluesselungen: AdsAufschluesselung[]
      web: { ok: true; zeilen: AdsWebErgebnis[] } | { ok: false; error: string }
      /** Meta-Pixel-Ergebnisse (Leads), falls vorhanden */
      metaLeads: number
    }
  | { ok: false; grund: 'kein_zugang' | 'keine_rechte' | 'fehler'; message: string }

const FELDER = 'spend,impressions,reach,frequency,inline_link_clicks,inline_link_click_ctr,cost_per_inline_link_click,cpm,actions'

function preset(z: AdsZeitraum): string {
  return z === '7' ? 'last_7d' : z === '30' ? 'last_30d' : 'maximum'
}

function werte(roh: Record<string, unknown> | undefined): AdsWerte | null {
  if (!roh) return null
  const n = (k: string) => (roh[k] != null && Number.isFinite(Number(roh[k])) ? Number(roh[k]) : null)
  const aktionen = (roh.actions as Array<{ action_type: string; value: string }> | undefined) ?? []
  const lpv = aktionen.find((a) => a.action_type === 'landing_page_view')
  return {
    ausgaben: n('spend') ?? 0,
    impressionen: n('impressions') ?? 0,
    reichweite: n('reach') ?? 0,
    frequenz: n('frequency'),
    linkKlicks: n('inline_link_clicks') ?? 0,
    ctr: n('inline_link_click_ctr'),
    cpc: n('cost_per_inline_link_click'),
    cpm: n('cpm'),
    seitenaufrufe: lpv ? Number(lpv.value) || 0 : 0,
    leads: aktionen.filter((a) => /lead/.test(a.action_type)).reduce((m, a) => Math.max(m, Number(a.value) || 0), 0),
  }
}

export async function ladeMetaAdsSnapshot(zeitraum: AdsZeitraum): Promise<AdsSnapshot> {
  const token = process.env.META_ADS_TOKEN?.trim() || process.env.META_GRAPH_TOKEN?.trim()
  const konto = process.env.META_AD_ACCOUNT_ID?.trim().replace(/^act_/, '')
  if (!token || !konto) return { ok: false, grund: 'kein_zugang', message: 'Werbekonto noch nicht verbunden.' }

  const get = async (pfad: string) => {
    const r = await fetch(`https://graph.facebook.com/v21.0/${pfad}${pfad.includes('?') ? '&' : '?'}access_token=${encodeURIComponent(token)}`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(8000),
    })
    const j = (await r.json().catch(() => ({}))) as Record<string, unknown>
    if (!r.ok) {
      const msg = String((j.error as { message?: string } | undefined)?.message ?? `Meta ${r.status}`)
      throw Object.assign(new Error(msg), { rechte: /ads_read|ads_management|permission/i.test(msg) })
    }
    return j
  }

  // Im Konto liegen auch ältere, fremde Kampagnen – nur TEO-Kampagnen zählen (Name enthält „TEO“)
  const nurTeo = `filtering=${encodeURIComponent(JSON.stringify([{ field: 'campaign.name', operator: 'CONTAIN', value: process.env.META_ADS_KAMPAGNE?.trim() || 'TEO' }]))}`
  try {
    const p = preset(zeitraum)
    const [info, ins, ads] = await Promise.all([
      get(`act_${konto}?fields=name,currency`),
      get(`act_${konto}/insights?fields=${FELDER}&date_preset=${p}&${nurTeo}`),
      get(
        `act_${konto}/ads?limit=50&${nurTeo}&fields=name,effective_status,campaign{name},creative{thumbnail_url,image_url},insights.date_preset(${p}){${FELDER}}`
      ),
    ])
    const anzeigen: AdsAnzeige[] = ((ads.data as Array<Record<string, unknown>> | undefined) ?? [])
      .map((a) => {
        const cr = a.creative as { thumbnail_url?: string; image_url?: string } | undefined
        const insData = (a.insights as { data?: Array<Record<string, unknown>> } | undefined)?.data?.[0]
        return {
          id: String(a.id),
          name: String(a.name ?? 'Anzeige'),
          status: String(a.effective_status ?? ''),
          kampagne: (a.campaign as { name?: string } | undefined)?.name ?? null,
          bild: cr?.image_url || cr?.thumbnail_url || null,
          werte: werte(insData),
        }
      })
      .filter((a) => a.status !== 'DELETED' && a.status !== 'ARCHIVED')
      .sort((a, b) => (b.werte?.ausgaben ?? 0) - (a.werte?.ausgaben ?? 0))
    const aufteilung = async (titel: string, breakdowns: string, label: (r: Record<string, string>) => string, max = 12): Promise<AdsAufschluesselung> => {
      try {
        const r = await get(`act_${konto}/insights?fields=spend,reach,impressions,inline_link_clicks&date_preset=${p}&breakdowns=${breakdowns}&limit=200&${nurTeo}`)
        const zeilen = ((r.data as Array<Record<string, string>> | undefined) ?? [])
          .map((x) => ({
            label: label(x),
            ausgaben: Number(x.spend) || 0,
            reichweite: Number(x.reach) || 0,
            impressionen: Number(x.impressions) || 0,
            linkKlicks: Number(x.inline_link_clicks) || 0,
          }))
          .sort((a, b) => b.impressionen - a.impressionen)
          .slice(0, max)
        return { titel, zeilen }
      } catch {
        return { titel, zeilen: [] }
      }
    }
    const GESCHLECHT: Record<string, string> = { male: 'Männer', female: 'Frauen', unknown: 'Unbekannt' }
    const PLATZ: Record<string, string> = {
      facebook: 'Facebook',
      instagram: 'Instagram',
      audience_network: 'Audience Network',
      messenger: 'Messenger',
      feed: 'Feed',
      story: 'Story',
      instagram_stories: 'Story',
      facebook_stories: 'Story',
      instagram_reels: 'Reels',
      facebook_reels: 'Reels',
      reels: 'Reels',
      marketplace: 'Marketplace',
      video_feeds: 'Video-Feed',
      instagram_explore: 'Entdecken',
      search: 'Suche',
      facebook_reels_overlay: 'Reels-Einblendung',
      instagram_profile_feed: 'Profil-Feed',
      facebook_profile_feed: 'Profil-Feed',
      instream_video: 'In-Stream-Video',
      right_hand_column: 'Rechte Spalte',
      an_classic: 'Apps & Websites',
      rewarded_video: 'Belohnungsvideo',
      instagram_search: 'Suche',
      threads_feed: 'Threads',
    }
    const GERAET: Record<string, string> = { iphone: 'iPhone', android_smartphone: 'Android-Handy', ipad: 'iPad', android_tablet: 'Android-Tablet', desktop: 'Computer', other: 'Sonstige' }
    const vonYmd =
      zeitraum === 'gesamt'
        ? '2026-11-01'
        : new Date(Date.now() - Number(zeitraum) * 86400000).toISOString().slice(0, 10)
    const [alter, geschlecht, region, platz, geraet, web] = await Promise.all([
      aufteilung('Alter', 'age', (r) => r.age),
      aufteilung('Geschlecht', 'gender', (r) => GESCHLECHT[r.gender] ?? r.gender),
      aufteilung('Region', 'region', (r) => r.region, 10),
      aufteilung('Plattform & Platzierung', 'publisher_platform,platform_position', (r) => `${PLATZ[r.publisher_platform] ?? r.publisher_platform} · ${PLATZ[r.platform_position] ?? r.platform_position.replace(/_/g, ' ')}`),
      aufteilung('Gerät', 'impression_device', (r) => GERAET[r.impression_device] ?? r.impression_device),
      fetchPostHogMetaErgebnisse(vonYmd).catch((e) => ({ ok: false as const, error: String(e) })),
    ])
    const gesamt = werte((ins.data as Array<Record<string, unknown>> | undefined)?.[0])
    return {
      ok: true,
      aufschluesselungen: [alter, geschlecht, region, platz, geraet],
      web,
      metaLeads: gesamt?.leads ?? 0,
      konto: String(info.name ?? `act_${konto}`),
      waehrung: String(info.currency ?? 'EUR'),
      zeitraum,
      gesamt,
      anzeigen,
    }
  } catch (e) {
    const rechte = Boolean((e as { rechte?: boolean }).rechte)
    console.error('[meta-ads]', e instanceof Error ? e.message : e)
    return rechte
      ? { ok: false, grund: 'keine_rechte', message: 'Der Meta-Zugang darf das Werbekonto noch nicht lesen (Recht „ads_read“ fehlt).' }
      : { ok: false, grund: 'fehler', message: 'Meta-Werbedaten konnten gerade nicht geladen werden.' }
  }
}
