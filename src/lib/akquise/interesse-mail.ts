import { logDbError } from '@/lib/errors/log-db-error'
import { supabaseAdmin } from '@/lib/supabase-admin'

/**
 * Akquise-Interesse aus Mail-Öffnungen/-Klicks.
 * Viele „Öffnungen“ sind keine Menschen: Apple Mail lädt Bilder vorab, Firmen-Scanner öffnen Mails und
 * rufen alle Links auf – meist Sekunden nach der Zustellung. Diese Ereignisse werden als „automatisch“
 * markiert und zählen nicht als echtes Lesen.
 */
const AUTO_SEKUNDEN = 60
const BOT_UA = /bot|crawl|spider|scan|preview|proofpoint|mimecast|barracuda|safelinks|messagelabs|trendmicro|sophos|python|curl|wget|headless|java\//i

function netzKurz(ip: string | undefined): string | null {
  if (!ip) return null
  if (ip.includes(':')) return ip.split(':').slice(0, 2).join(':')
  return ip.split('.').slice(0, 2).join('.')
}

function berlinTag(iso: string): string {
  return new Date(iso).toLocaleDateString('de-DE', { timeZone: 'Europe/Berlin' })
}

type Roh = { userAgent?: string; ipAddress?: string; link?: string }

export async function akquiseMailEreignis(args: {
  emailLogId: string
  typ: 'oeffnung' | 'klick'
  zeit: string
  zugestelltAm: string | null
  daten?: Roh
}): Promise<void> {
  const { data: z, error } = await supabaseAdmin
    .from('akquise_verwaltungen')
    .select('id')
    .eq('mail_email_log_id', args.emailLogId)
    .maybeSingle()
  if (error) logDbError('akquise-interesse:zeile', error)
  if (!z) return
  const verwaltungId = (z as { id: string }).id

  const sek = args.zugestelltAm ? Math.round((Date.parse(args.zeit) - Date.parse(args.zugestelltAm)) / 1000) : null
  const ua = args.daten?.userAgent?.slice(0, 300) ?? null
  const automatisch = (sek != null && sek < AUTO_SEKUNDEN) || Boolean(ua && BOT_UA.test(ua))
  const { error: e1 } = await supabaseAdmin.from('akquise_mail_ereignisse').insert({
    verwaltung_id: verwaltungId,
    email_log_id: args.emailLogId,
    typ: args.typ,
    zeit: args.zeit,
    sekunden_nach_zustellung: sek,
    automatisch,
    geraet: ua,
    netz: netzKurz(args.daten?.ipAddress),
    link: args.daten?.link?.slice(0, 500) ?? null,
  })
  if (e1) logDbError('akquise-interesse:ereignis', e1)
  await akquiseMailInteresseNeu(verwaltungId)
}

/** Klick-Bündel: mehrere verschiedene Links innerhalb von 3 s – so arbeiten Mail-Scanner, keine Menschen. */
export function istKlickBuendel(klicks: Array<{ zeit: string; link: string | null }>, e: { zeit: string; link: string | null }): boolean {
  const t = Date.parse(e.zeit)
  return klicks.some((k) => k !== e && k.link !== e.link && Math.abs(Date.parse(k.zeit) - t) < 3000)
}

const ist_website_link = (link: string | null) => Boolean(link && /servus-teo\.de/i.test(link))

/** Verdichtet alle Ereignisse der Verwaltung zu Zahlen an der Zeile (inkl. Website-Besuche ohne Scanner). */
export async function akquiseMailInteresseNeu(verwaltungId: string): Promise<void> {
  const [{ data, error }, { data: webRoh, error: ew }, { data: zeile }] = await Promise.all([
    supabaseAdmin.from('akquise_mail_ereignisse').select('id, typ, zeit, automatisch, netz, link').eq('verwaltung_id', verwaltungId).order('zeit'),
    supabaseAdmin
      .from('akquise_web_besuche')
      .select('id, beginn, zuletzt, sekunden, scroll_max, abschnitte, automatisch')
      .eq('verwaltung_id', verwaltungId)
      .order('beginn'),
    supabaseAdmin.from('akquise_verwaltungen').select('mail_email_log_id').eq('id', verwaltungId).maybeSingle(),
  ])
  if (error || ew) {
    logDbError('akquise-interesse:laden', error ?? ew)
    return
  }
  const ev = (data ?? []) as Array<{ id: string; typ: string; zeit: string; automatisch: boolean; netz: string | null; link: string | null }>
  const klicks = ev.filter((e) => e.typ === 'klick')

  // Scanner-Bündel dauerhaft als automatisch markieren (auch für den Verlauf)
  const buendel = klicks.filter((k) => !k.automatisch && istKlickBuendel(klicks, k)).map((k) => k.id)
  if (buendel.length) {
    const { error: eb } = await supabaseAdmin.from('akquise_mail_ereignisse').update({ automatisch: true }).in('id', buendel)
    if (eb) logDbError('akquise-interesse:buendel', eb)
    for (const k of klicks) if (buendel.includes(k.id)) k.automatisch = true
  }
  const echt = ev.filter((e) => !e.automatisch)

  // Website-„Besuch“ bis 5 Min. nach einem automatischen Website-Klick, ohne echten Klick dazwischen → Scanner
  const web = (webRoh ?? []) as Array<{ id: string; beginn: string; zuletzt: string; sekunden: number; scroll_max: number; abschnitte: string[]; automatisch: boolean }>
  const autoWeb: string[] = []
  for (const w of web) {
    if (w.automatisch || w.sekunden > 5) continue
    const t = Date.parse(w.beginn)
    const nahe = (k: { zeit: string }) => t - Date.parse(k.zeit) >= -10_000 && t - Date.parse(k.zeit) <= 300_000
    const autoKlick = klicks.some((k) => k.automatisch && ist_website_link(k.link) && nahe(k))
    const echterKlick = klicks.some((k) => !k.automatisch && ist_website_link(k.link) && nahe(k))
    if (autoKlick && !echterKlick) autoWeb.push(w.id)
  }
  if (autoWeb.length) {
    const { error: ea } = await supabaseAdmin.from('akquise_web_besuche').update({ automatisch: true }).in('id', autoWeb)
    if (ea) logDbError('akquise-interesse:web-auto', ea)
    for (const w of web) if (autoWeb.includes(w.id)) w.automatisch = true
  }
  const webEcht = web.filter((w) => !w.automatisch)

  // Öffnungen von vor der genauen Messung stehen nur als Zähler im Mail-Protokoll (ohne Zeitpunkt).
  // Sie werden so eingeordnet wie die erste gemessene Öffnung (Scanner → automatisch, sonst echt).
  let alteOeffnungen = 0
  const logId = (zeile as { mail_email_log_id: string | null } | null)?.mail_email_log_id
  if (logId) {
    const { data: l } = await supabaseAdmin.from('email_log').select('oeffnungen').eq('id', logId).maybeSingle()
    alteOeffnungen = Math.max(0, ((l as { oeffnungen: number | null } | null)?.oeffnungen ?? 0) - ev.filter((e) => e.typ === 'oeffnung').length)
  }
  const ersteOeffnung = ev.find((e) => e.typ === 'oeffnung')
  const alteAuto = Boolean(ersteOeffnung?.automatisch)
  const echteOeffnungen = echt.filter((e) => e.typ === 'oeffnung').length + (alteAuto ? 0 : alteOeffnungen)
  const echteKlicks = echt.filter((e) => e.typ === 'klick').length
  const zuletzt = [...echt.map((e) => e.zeit), ...webEcht.map((w) => w.zuletzt)].sort().at(-1) ?? null
  const patch = {
    mail_echte_oeffnungen: echteOeffnungen,
    mail_auto_oeffnungen: ev.filter((e) => e.typ === 'oeffnung').length + alteOeffnungen - echteOeffnungen,
    mail_echte_klicks: echteKlicks,
    mail_oeffnung_tage: new Set(echt.map((e) => berlinTag(e.zeit))).size,
    mail_netze: new Set(echt.map((e) => e.netz).filter(Boolean)).size,
    web_besuche: webEcht.length,
    web_sekunden: webEcht.reduce((n, w) => n + w.sekunden, 0),
    web_scroll_max: webEcht.reduce((n, w) => Math.max(n, w.scroll_max), 0),
    web_abschnitte: Array.from(new Set(webEcht.flatMap((w) => w.abschnitte))),
    web_zuletzt: webEcht.length ? webEcht[webEcht.length - 1].zuletzt : null,
    interesse_zuletzt: zuletzt,
  }
  const { error: e2 } = await supabaseAdmin.from('akquise_verwaltungen').update(patch).eq('id', verwaltungId)
  if (e2) logDbError('akquise-interesse:zeile-update', e2)
}
