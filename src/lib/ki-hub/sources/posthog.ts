import 'server-only'

import type { KiHubQuelleResult } from '@/lib/ki-hub/types'
import { MARKE } from '@/lib/marke'

export type MarketingDateRange = {
  /** YYYY-MM-DD */
  from: string
  /** YYYY-MM-DD */
  to: string
}

export type RechnerFunnelStep = {
  key: string
  label: string
  /** Unique persons (distinct_id) */
  count: number
}

function extractTrendCount(raw: unknown): number | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as { results?: Array<{ count?: number; data?: number[] }> }
  const first = r.results?.[0]
  if (first?.count != null) return first.count
  if (Array.isArray(first?.data)) {
    return first.data.reduce((a, b) => a + (b ?? 0), 0)
  }
  return null
}

function posthogConfig():
  | { ok: true; host: string; projectId: string; apiKey: string }
  | { ok: false; error: string } {
  const apiKey = process.env.POSTHOG_API_KEY?.trim()
  const projectId = process.env.POSTHOG_PROJECT_ID?.trim()
  if (!apiKey || !projectId) {
    return { ok: false, error: 'POSTHOG_API_KEY oder POSTHOG_PROJECT_ID fehlt' }
  }
  return {
    ok: true,
    host: process.env.POSTHOG_HOST?.trim() || 'https://eu.posthog.com',
    projectId,
    apiKey,
  }
}

async function posthogQuery(
  cfg: { host: string; projectId: string; apiKey: string },
  body: unknown
): Promise<{ ok: true; json: unknown } | { ok: false; error: string }> {
  try {
    const res = await fetch(`${cfg.host}/api/projects/${cfg.projectId}/query/`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cfg.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
      next: { revalidate: 0 },
      signal: AbortSignal.timeout(4000),
    })
    const text = await res.text()
    if (!res.ok) {
      let hint = ''
      if (res.status === 401 || res.status === 403) {
        hint =
          ' — Personal API Key mit Scope „Query Read“ verwenden (nicht phc_-Ingest-Key). Host (eu/us) und PROJECT_ID prüfen.'
      }
      return { ok: false, error: `PostHog ${res.status}: ${text.slice(0, 120)}${hint}` }
    }
    try {
      return { ok: true, json: JSON.parse(text) as unknown }
    } catch {
      return { ok: false, error: 'PostHog: keine JSON-Antwort (Host/Key prüfen)' }
    }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'PostHog Fehler' }
  }
}

function defaultRange(range?: MarketingDateRange): { from: string; to: string } {
  if (range?.from && range?.to) return { from: range.from, to: range.to }
  const end = new Date()
  const start = new Date(end)
  start.setDate(start.getDate() - 7)
  return { from: start.toISOString().slice(0, 10), to: end.toISOString().slice(0, 10) }
}

/** Bärenwald und TEO teilen sich ein PostHog-Projekt — Seitenaufrufe nur von der eigenen Website zählen. */
const WEBSITE_HOSTS = [MARKE.websiteHost, `www.${MARKE.websiteHost}`]

function hogqlDateLiteral(ymd: string): string {
  // YYYY-MM-DD → safe literal for HogQL
  const safe = ymd.replace(/[^0-9-]/g, '').slice(0, 10)
  return `'${safe}'`
}

export async function fetchPostHogSummary(
  range?: MarketingDateRange
): Promise<KiHubQuelleResult<Record<string, unknown>>> {
  const cfg = posthogConfig()
  if (!cfg.ok) return { status: 'unavailable', error: cfg.error }

  const { from: dateFrom, to: dateTo } = defaultRange(range)

  const result = await posthogQuery(cfg, {
    query: {
      kind: 'TrendsQuery',
      series: [{ event: '$pageview', kind: 'EventsNode' }],
      properties: [{ key: '$host', value: WEBSITE_HOSTS, operator: 'exact', type: 'event' }],
      dateRange: {
        date_from: dateFrom,
        date_to: dateTo,
      },
    },
    name: 'crm-dashboard-pageviews',
  })

  if (!result.ok) return { status: 'unavailable', error: result.error }

  const pageviews = extractTrendCount(result.json)

  return {
    status: 'ok',
    data: {
      pageviews_7d: pageviews,
      pageviews: pageviews,
      date_from: dateFrom,
      date_to: dateTo,
      host: cfg.host,
      project_id: cfg.projectId,
    },
  }
}

function parseHogqlRows(json: unknown): unknown[][] {
  if (!json || typeof json !== 'object') return []
  const r = json as { results?: unknown }
  if (!Array.isArray(r.results)) return []
  // HogQL: results is array of rows; Trends sometimes nest differently
  if (r.results.length && Array.isArray(r.results[0])) {
    return r.results as unknown[][]
  }
  return []
}

/** Event-Namen eines Anfrage-Wegs: Bärenwald-Rechner oder TEO-Anfrage (servus-teo.de). */
const FUNNEL_EVENTS = MARKE.id === 'teo'
  ? { start: 'teo_anfrage_start', schritt: 'teo_anfrage_schritt', lead: 'teo_anfrage_abgeschickt' }
  : { start: 'rechner_start', schritt: 'rechner_schritt', lead: 'lead_abgeschickt' }

/** Rechner-Funnel bzw. TEO-Anfrage-Weg: Start → Schritte → Anfrage abgeschickt (unique persons). */
export async function fetchPostHogRechnerFunnel(
  range?: MarketingDateRange
): Promise<
  KiHubQuelleResult<{
    start: number
    lead: number
    steps: RechnerFunnelStep[]
  }>
> {
  const cfg = posthogConfig()
  if (!cfg.ok) return { status: 'unavailable', error: cfg.error }

  const { from, to } = defaultRange(range)
  const fromLit = hogqlDateLiteral(from)
  const toLit = hogqlDateLiteral(to)

  const timeFilter = `timestamp >= toDateTime(${fromLit}) AND timestamp < toDateTime(${toLit}) + INTERVAL 1 DAY`

  const [startsRes, leadsRes, stepsRes] = await Promise.all([
    posthogQuery(cfg, {
      query: {
        kind: 'HogQLQuery',
        query: `SELECT count(DISTINCT distinct_id) FROM events WHERE event = '${FUNNEL_EVENTS.start}' AND ${timeFilter}`,
      },
      name: 'crm-rechner-start',
    }),
    posthogQuery(cfg, {
      query: {
        kind: 'HogQLQuery',
        query: `SELECT count(DISTINCT distinct_id) FROM events WHERE event = '${FUNNEL_EVENTS.lead}' AND ${timeFilter}`,
      },
      name: 'crm-rechner-lead',
    }),
    posthogQuery(cfg, {
      query: {
        kind: 'HogQLQuery',
        query: `
SELECT
  toIntOrZero(toString(properties.schritt_nummer)) AS schritt,
  any(toString(properties.schritt_name)) AS name,
  count(DISTINCT distinct_id) AS persons
FROM events
WHERE event = '${FUNNEL_EVENTS.schritt}'
  AND ${timeFilter}
  AND properties.schritt_nummer IS NOT NULL
GROUP BY schritt
HAVING schritt > 0
ORDER BY schritt ASC
LIMIT 40
`.trim(),
      },
      name: 'crm-rechner-schritte',
    }),
  ])

  if (!startsRes.ok && !leadsRes.ok && !stepsRes.ok) {
    return {
      status: 'unavailable',
      error: startsRes.ok ? (leadsRes.ok ? stepsRes.error! : leadsRes.error!) : startsRes.error!,
    }
  }

  const startRows = startsRes.ok ? parseHogqlRows(startsRes.json) : []
  const leadRows = leadsRes.ok ? parseHogqlRows(leadsRes.json) : []
  const stepRows = stepsRes.ok ? parseHogqlRows(stepsRes.json) : []

  const start = Number(startRows[0]?.[0] ?? 0) || 0
  const lead = Number(leadRows[0]?.[0] ?? 0) || 0

  const steps: RechnerFunnelStep[] = stepRows
    .map((row) => {
      const schritt = Number(row[0])
      const name = String(row[1] ?? '').trim() || `Schritt ${schritt}`
      const count = Number(row[2] ?? 0) || 0
      if (!Number.isFinite(schritt) || schritt <= 0) return null
      return {
        key: `schritt-${schritt}`,
        label: name,
        count,
      } satisfies RechnerFunnelStep
    })
    .filter((x): x is RechnerFunnelStep => x != null)

  return {
    status: 'ok',
    data: { start, lead, steps },
    error:
      !startsRes.ok || !leadsRes.ok || !stepsRes.ok
        ? [startsRes, leadsRes, stepsRes]
            .filter((r): r is { ok: false; error: string } => !r.ok)
            .map((r) => r.error)
            .join(' · ')
        : undefined,
  }
}

/**
 * Ergebnis der Meta-Anzeigen auf der Website (nur Besucher mit Statistik-Einwilligung):
 * je utm_content (= Anzeige) Besucher, gestartete und abgeschickte Anfragen.
 */
export async function fetchPostHogMetaErgebnisse(
  vonYmd: string
): Promise<{ ok: true; zeilen: Array<{ anzeige: string; besucher: number; gestartet: number; anfragen: number }> } | { ok: false; error: string }> {
  const cfg = posthogConfig()
  if (!cfg.ok) return { ok: false, error: cfg.error }
  const von = hogqlDateLiteral(vonYmd)
  const zeit = `timestamp >= toDateTime(${von})`
  const r = await posthogQuery(cfg, {
    query: {
      kind: 'HogQLQuery',
      query: `
SELECT m.ad AS ad, e.event AS ev, count(DISTINCT e.distinct_id) AS n
FROM events e
INNER JOIN (
  SELECT distinct_id, any(toString(properties.utm_content)) AS ad
  FROM events
  WHERE event = '$pageview' AND toString(properties.utm_source) = 'meta' AND ${zeit}
  GROUP BY distinct_id
) AS m ON e.distinct_id = m.distinct_id
WHERE e.event IN ('$pageview', '${FUNNEL_EVENTS.start}', '${FUNNEL_EVENTS.lead}') AND e.${zeit}
GROUP BY ad, ev
LIMIT 200
`.trim(),
    },
    name: 'crm-meta-ergebnisse',
  })
  if (!r.ok) return { ok: false, error: r.error }
  const map = new Map<string, { anzeige: string; besucher: number; gestartet: number; anfragen: number }>()
  for (const row of parseHogqlRows(r.json)) {
    const ad = String(row[0] || 'ohne Kennung')
    const z = map.get(ad) ?? { anzeige: ad, besucher: 0, gestartet: 0, anfragen: 0 }
    const n = Number(row[2]) || 0
    if (row[1] === '$pageview') z.besucher = n
    else if (row[1] === FUNNEL_EVENTS.start) z.gestartet = n
    else if (row[1] === FUNNEL_EVENTS.lead) z.anfragen = n
    map.set(ad, z)
  }
  return { ok: true, zeilen: [...map.values()].sort((a, b) => b.besucher - a.besucher) }
}

export type WebsiteTeil = { label: string; besucher: number; extra?: string }
export type WebsiteSeite = { pfad: string; aufrufe: number; scroll: number | null; sekunden: number | null }
export type WebsiteDetails = {
  besucher: number
  aufrufe: number
  scroll: number | null
  sekunden: number | null
  anfragenGestartet: number
  anfragen: number
  quellen: Array<WebsiteTeil & { gestartet: number; anfragen: number }>
  orte: WebsiteTeil[]
  geraete: WebsiteTeil[]
  seiten: WebsiteSeite[]
  abschnitte: WebsiteTeil[]
}

/**
 * Website allgemein (alle Besucher mit Statistik-Einwilligung): Herkunft, Orte, Geräte,
 * Seiten mit Scrolltiefe/Lesezeit (Median aus $pageleave), gelesene Abschnitte.
 */
export async function fetchPostHogWebsiteDetails(tage: number): Promise<{ ok: true; daten: WebsiteDetails } | { ok: false; error: string }> {
  const cfg = posthogConfig()
  if (!cfg.ok) return { ok: false, error: cfg.error }
  const hosts = WEBSITE_HOSTS.map((h) => `'${h.replace(/'/g, '')}'`).join(', ')
  // Nur öffentliche Website – Portal, Arbeitsplatz und Partnerbereich sind Kunden-/Partner-Nutzung
  const intern = (feld: string) =>
    `(toString(properties.${feld}) LIKE '/portal%' OR toString(properties.${feld}) LIKE '/arbeitsplatz%' OR toString(properties.${feld}) LIKE '/partner%' OR toString(properties.${feld}) LIKE '/mein%' OR toString(properties.${feld}) LIKE '/melden%')`
  const basis = `properties.$host IN (${hosts}) AND timestamp > now() - INTERVAL ${Math.max(1, Math.min(365, Math.round(tage)))} DAY
    AND NOT (event = '$pageview' AND ${intern('$pathname')}) AND NOT (event = '$pageleave' AND ${intern('$prev_pageview_pathname')})`
  const utm = `ifNull(toString(properties.utm_source), '')`
  const kanal = `multiIf(
    ${utm} = 'meta', 'Meta-Anzeigen',
    ${utm} = 'akquise', 'Akquise-Mail',
    ${utm} = 'brief', 'Brief (QR-Code)',
    ${utm} NOT IN ('', 'null', 'None'), concat('Kampagne: ', ${utm}),
    toString(properties.$referring_domain) ILIKE '%google%', 'Google',
    toString(properties.$referring_domain) ILIKE '%bing%' OR toString(properties.$referring_domain) ILIKE '%duckduckgo%' OR toString(properties.$referring_domain) ILIKE '%ecosia%', 'Andere Suchmaschine',
    toString(properties.$referring_domain) ILIKE '%instagram%' OR toString(properties.$referring_domain) ILIKE '%facebook%', 'Instagram/Facebook',
    toString(properties.$referring_domain) ILIKE '%linkedin%', 'LinkedIn',
    toString(properties.$referring_domain) ILIKE '%servus-teo.de%', 'Eigene Seiten / CRM (intern)',
    toString(properties.$referring_domain) IN ('', '$direct') OR properties.$referring_domain IS NULL, 'Direkt (Adresse/Lesezeichen)',
    'Andere Website'
  )`
  const q = (name: string, query: string) => posthogQuery(cfg, { query: { kind: 'HogQLQuery', query }, name })
  const [gesamt, quellen, orte, geraete, seiten, abschnitte] = await Promise.all([
    q(
      'crm-web-gesamt',
      `SELECT count(DISTINCT if(event = '$pageview', distinct_id, NULL)), countIf(event = '$pageview'),
        quantileIf(0.5)(toFloat(properties.$prev_pageview_max_scroll_percentage), event = '$pageleave'),
        quantileIf(0.5)(toFloat(properties.$prev_pageview_duration), event = '$pageleave'),
        count(DISTINCT if(event = '${FUNNEL_EVENTS.start}', distinct_id, NULL)),
        count(DISTINCT if(event = '${FUNNEL_EVENTS.lead}', distinct_id, NULL))
       FROM events WHERE ${basis}`
    ),
    q(
      'crm-web-quellen',
      `SELECT k, count(), countIf(s), countIf(l) FROM (
         SELECT distinct_id, argMinIf(${kanal}, timestamp, event = '$pageview') AS k,
           max(event = '${FUNNEL_EVENTS.start}') AS s, max(event = '${FUNNEL_EVENTS.lead}') AS l
         FROM events WHERE ${basis} AND event IN ('$pageview', '${FUNNEL_EVENTS.start}', '${FUNNEL_EVENTS.lead}')
         GROUP BY distinct_id
       ) WHERE k != '' GROUP BY k ORDER BY count() DESC LIMIT 12`
    ),
    q(
      'crm-web-orte',
      `SELECT coalesce(toString(properties.$geoip_city_name), 'Unbekannt'), count(DISTINCT distinct_id) FROM events WHERE event = '$pageview' AND ${basis} GROUP BY 1 ORDER BY 2 DESC LIMIT 10`
    ),
    q(
      'crm-web-geraete',
      `SELECT coalesce(toString(properties.$device_type), 'Unbekannt'), count(DISTINCT distinct_id) FROM events WHERE event = '$pageview' AND ${basis} GROUP BY 1 ORDER BY 2 DESC LIMIT 5`
    ),
    q(
      'crm-web-seiten',
      `SELECT p, sum(a), max(sc), max(du) FROM (
         SELECT toString(properties.$pathname) AS p, count() AS a, NULL AS sc, NULL AS du FROM events WHERE event = '$pageview' AND ${basis} GROUP BY p
         UNION ALL
         SELECT toString(properties.$prev_pageview_pathname) AS p, 0 AS a,
           quantile(0.5)(toFloat(properties.$prev_pageview_max_scroll_percentage)) AS sc,
           quantile(0.5)(toFloat(properties.$prev_pageview_duration)) AS du
         FROM events WHERE event = '$pageleave' AND ${basis} GROUP BY p
       ) GROUP BY p ORDER BY sum(a) DESC LIMIT 12`
    ),
    q(
      'crm-web-abschnitte',
      `SELECT toString(properties.abschnitt), count(DISTINCT distinct_id) FROM events WHERE event = 'teo_abschnitt_gesehen' AND ${basis} GROUP BY 1 ORDER BY 2 DESC LIMIT 12`
    ),
  ])
  if (!gesamt.ok) return { ok: false, error: gesamt.error }
  const zeilen = (r: Awaited<ReturnType<typeof q>>) => (r.ok ? parseHogqlRows(r.json) : [])
  const num = (v: unknown) => (v == null || !Number.isFinite(Number(v)) ? null : Number(v))
  const pct = (v: unknown) => {
    const n = num(v)
    return n == null ? null : Math.round(n <= 1 ? n * 100 : n)
  }
  const g = zeilen(gesamt)[0] ?? []
  const teil = (r: Awaited<ReturnType<typeof q>>) => zeilen(r).map((x) => ({ label: String(x[0] ?? 'Unbekannt'), besucher: Number(x[1]) || 0 }))
  return {
    ok: true,
    daten: {
      besucher: Number(g[0]) || 0,
      aufrufe: Number(g[1]) || 0,
      scroll: pct(g[2]),
      sekunden: num(g[3]) == null ? null : Math.round(num(g[3])!),
      anfragenGestartet: Number(g[4]) || 0,
      anfragen: Number(g[5]) || 0,
      quellen: zeilen(quellen).map((x) => ({ label: String(x[0]), besucher: Number(x[1]) || 0, gestartet: Number(x[2]) || 0, anfragen: Number(x[3]) || 0 })),
      orte: teil(orte).map((o) => ({ ...o, label: o.label === 'Munich' ? 'München' : o.label })),
      geraete: teil(geraete).map((o) => ({ ...o, label: ({ Desktop: 'Computer', Mobile: 'Handy', Tablet: 'Tablet' } as Record<string, string>)[o.label] ?? o.label })),
      seiten: zeilen(seiten)
        .filter((x) => x[0] && x[0] !== 'null')
        .map((x) => ({ pfad: String(x[0]), aufrufe: Number(x[1]) || 0, scroll: pct(x[2]), sekunden: num(x[3]) == null ? null : Math.round(num(x[3])!) })),
      abschnitte: teil(abschnitte),
    },
  }
}
