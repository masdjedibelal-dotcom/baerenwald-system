import { NextRequest, NextResponse } from 'next/server'

import { akquiseMailInteresseNeu } from '@/lib/akquise/interesse-mail'
import { logDbError } from '@/lib/errors/log-db-error'
import { supabaseAdmin } from '@/lib/supabase-admin'

export const dynamic = 'force-dynamic'

/** Frist laut Datenschutzerklärung (Abschnitt „E-Mails an Hausverwaltungen und persönliche Links“). */
const FRIST_MONATE = 12

function cronAuthorized(req: NextRequest): boolean {
  const secret = process.env.CRON_SECRET
  if (!secret) return false
  return req.headers.get('authorization') === `Bearer ${secret}`
}

/**
 * Täglich: Öffnungen/Klicks und Website-Besuche aus Akquise-Mails nach 12 Monaten löschen
 * und die Zahlen an der Verwaltung neu berechnen.
 */
export async function GET(req: NextRequest) {
  if (!cronAuthorized(req)) return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 })
  const grenze = new Date()
  grenze.setMonth(grenze.getMonth() - FRIST_MONATE)
  const iso = grenze.toISOString()

  const [ev, web] = await Promise.all([
    supabaseAdmin.from('akquise_mail_ereignisse').delete().lt('zeit', iso).select('verwaltung_id'),
    supabaseAdmin.from('akquise_web_besuche').delete().lt('beginn', iso).select('verwaltung_id'),
  ])
  if (ev.error) logDbError('cron/akquise-loeschen:mail', ev.error)
  if (web.error) logDbError('cron/akquise-loeschen:web', web.error)

  const betroffen = new Set<string>([
    ...((ev.data ?? []) as Array<{ verwaltung_id: string }>).map((x) => x.verwaltung_id),
    ...((web.data ?? []) as Array<{ verwaltung_id: string }>).map((x) => x.verwaltung_id),
  ])
  for (const id of betroffen) {
    await akquiseMailInteresseNeu(id)
    const { data, error } = await supabaseAdmin.from('akquise_web_besuche').select('beginn, sekunden, scroll_max, abschnitte').eq('verwaltung_id', id)
    if (error) {
      logDbError('cron/akquise-loeschen:web-rest', error)
      continue
    }
    const rest = (data ?? []) as Array<{ beginn: string; sekunden: number; scroll_max: number; abschnitte: string[] }>
    const { error: e2 } = await supabaseAdmin
      .from('akquise_verwaltungen')
      .update({
        web_besuche: rest.length,
        web_sekunden: rest.reduce((n, x) => n + x.sekunden, 0),
        web_scroll_max: rest.reduce((n, x) => Math.max(n, x.scroll_max), 0),
        web_abschnitte: Array.from(new Set(rest.flatMap((x) => x.abschnitte))),
        web_zuletzt: rest.length ? rest.map((x) => x.beginn).sort().at(-1) : null,
      })
      .eq('id', id)
    if (e2) logDbError('cron/akquise-loeschen:summen', e2)
  }
  return NextResponse.json({
    ok: true,
    grenze: iso,
    mailEreignisse: ev.data?.length ?? 0,
    webBesuche: web.data?.length ?? 0,
    verwaltungen: betroffen.size,
  })
}
