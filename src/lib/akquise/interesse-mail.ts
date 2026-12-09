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

/** Verdichtet alle Ereignisse der Verwaltung zu Zahlen an der Zeile. */
export async function akquiseMailInteresseNeu(verwaltungId: string): Promise<void> {
  const { data, error } = await supabaseAdmin
    .from('akquise_mail_ereignisse')
    .select('typ, zeit, automatisch, netz, link')
    .eq('verwaltung_id', verwaltungId)
    .order('zeit')
  if (error) {
    logDbError('akquise-interesse:laden', error)
    return
  }
  const ev = (data ?? []) as Array<{ typ: string; zeit: string; automatisch: boolean; netz: string | null; link: string | null }>
  // Scanner rufen mehrere Links fast gleichzeitig auf → solche Klick-Bündel sind automatisch
  const klicks = ev.filter((e) => e.typ === 'klick')
  const echt = ev.filter((e) => {
    if (e.automatisch) return false
    if (e.typ !== 'klick') return true
    const t = Date.parse(e.zeit)
    return !klicks.some((k) => k !== e && k.link !== e.link && Math.abs(Date.parse(k.zeit) - t) < 3000)
  })
  const echteOeffnungen = echt.filter((e) => e.typ === 'oeffnung').length
  const echteKlicks = echt.filter((e) => e.typ === 'klick').length
  const patch = {
    mail_echte_oeffnungen: echteOeffnungen,
    mail_auto_oeffnungen: ev.filter((e) => e.typ === 'oeffnung').length - echteOeffnungen,
    mail_echte_klicks: echteKlicks,
    mail_oeffnung_tage: new Set(echt.map((e) => berlinTag(e.zeit))).size,
    mail_netze: new Set(echt.map((e) => e.netz).filter(Boolean)).size,
    interesse_zuletzt: echt.length ? echt[echt.length - 1].zeit : null,
  }
  const { error: e2 } = await supabaseAdmin.from('akquise_verwaltungen').update(patch).eq('id', verwaltungId)
  if (e2) logDbError('akquise-interesse:zeile-update', e2)
}
