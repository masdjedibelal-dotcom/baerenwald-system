import { logDbError } from '@/lib/errors/log-db-error'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { akquiseMailEreignis } from '@/lib/akquise/interesse-mail'

/** Resend-Status-Events → Spalten in email_log (+ Akquise-Zeile). */
export const MAIL_STATUS_EVENTS = new Set([
  'email.delivered',
  'email.delivery_delayed',
  'email.opened',
  'email.clicked',
  'email.bounced',
  'email.complained',
])

type StatusEvent = {
  type?: string
  created_at?: string
  data?: {
    email_id?: string
    bounce?: { message?: string; type?: string; subType?: string }
    click?: { link?: string; userAgent?: string; ipAddress?: string }
    /** nicht in den SDK-Typen, wird aber teils mitgeliefert */
    open?: { userAgent?: string; ipAddress?: string }
  }
}

/** Rang je Stand — ein späteres „zugestellt“ überschreibt kein „geöffnet“. */
const RANG: Record<string, number> = {
  gesendet: 0,
  verzoegert: 1,
  zugestellt: 2,
  geoeffnet: 3,
  geklickt: 4,
  unzustellbar: 5,
  spam: 6,
}

function hoeher(alt: string | null | undefined, neu: string): string {
  return (RANG[neu] ?? 0) >= (RANG[alt ?? 'gesendet'] ?? 0) ? neu : (alt as string)
}

type LogZeile = {
  id: string
  kontext_typ: string | null
  zugestellt_am: string | null
  geoeffnet_am: string | null
  oeffnungen: number
  geklickt_am: string | null
  klicks: number
}

export async function verarbeiteMailStatusEvent(body: StatusEvent): Promise<{ ok: boolean; skipped?: string }> {
  const resendId = body.data?.email_id
  if (!body.type || !MAIL_STATUS_EVENTS.has(body.type) || !resendId) return { ok: true, skipped: 'kein Status-Event' }

  const { data: log, error } = await supabaseAdmin
    .from('email_log')
    .select('id, kontext_typ, zugestellt_am, geoeffnet_am, oeffnungen, geklickt_am, klicks')
    .eq('resend_id', resendId)
    .maybeSingle()
  if (error) {
    logDbError('mail-tracking:laden', error)
    return { ok: false }
  }
  if (!log) return { ok: true, skipped: 'Mail unbekannt' }
  const l = log as LogZeile
  const zeit = body.created_at ?? new Date().toISOString()

  const patch: Record<string, unknown> = {}
  let stand = 'gesendet'
  switch (body.type) {
    case 'email.delivered':
      patch.zugestellt_am = l.zugestellt_am ?? zeit
      stand = 'zugestellt'
      break
    case 'email.delivery_delayed':
      patch.zustell_info = 'Zustellung verzögert'
      stand = 'verzoegert'
      break
    case 'email.opened':
      patch.geoeffnet_am = l.geoeffnet_am ?? zeit
      patch.oeffnungen = (l.oeffnungen ?? 0) + 1
      stand = 'geoeffnet'
      break
    case 'email.clicked':
      patch.geklickt_am = l.geklickt_am ?? zeit
      patch.klicks = (l.klicks ?? 0) + 1
      if (body.data?.click?.link) patch.zustell_info = `Klick: ${body.data.click.link}`.slice(0, 500)
      stand = 'geklickt'
      break
    case 'email.bounced':
      patch.unzustellbar_am = zeit
      patch.status = 'unzustellbar'
      patch.zustell_info = (body.data?.bounce?.message || body.data?.bounce?.type || 'Unzustellbar').slice(0, 500)
      stand = 'unzustellbar'
      break
    case 'email.complained':
      patch.spam_am = zeit
      patch.zustell_info = 'Als Spam markiert'
      stand = 'spam'
      break
  }

  const { error: e2 } = await supabaseAdmin.from('email_log').update(patch).eq('id', l.id)
  if (e2) logDbError('mail-tracking:email_log', e2)

  if (l.kontext_typ === 'akquise') {
    const { data: z, error: e3 } = await supabaseAdmin
      .from('akquise_verwaltungen')
      .select('id, mail_status')
      .eq('mail_email_log_id', l.id)
      .maybeSingle()
    if (e3) logDbError('mail-tracking:akquise-laden', e3)
    if (z) {
      const zp: Record<string, unknown> = { mail_status: hoeher((z as { mail_status: string | null }).mail_status, stand) }
      if (typeof patch.oeffnungen === 'number') zp.mail_oeffnungen = patch.oeffnungen
      if (typeof patch.klicks === 'number') zp.mail_klicks = patch.klicks
      const { error: e4 } = await supabaseAdmin.from('akquise_verwaltungen').update(zp).eq('id', (z as { id: string }).id)
      if (e4) logDbError('mail-tracking:akquise', e4)
    }
    if (body.type === 'email.opened' || body.type === 'email.clicked') {
      await akquiseMailEreignis({
        emailLogId: l.id,
        typ: body.type === 'email.opened' ? 'oeffnung' : 'klick',
        zeit,
        zugestelltAm: l.zugestellt_am,
        daten: body.type === 'email.opened' ? body.data?.open : body.data?.click,
      })
    }
  }
  return { ok: true }
}
