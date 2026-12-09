'use server'

import { randomBytes, randomUUID } from 'crypto'
import { revalidatePath } from 'next/cache'
import { saveKunde } from '@/app/actions/kunden'
import { requireStaffAndServiceRole } from '@/lib/auth/require-staff-service-role'
import { logDbError } from '@/lib/errors/log-db-error'
import { getMailBranding } from '@/lib/get-mail-branding'
import { plainTextToMailParagraphs } from '@/lib/mail/freitext-kunden-mail'
import { mailHtmlBase } from '@/lib/mail-templates'
import { emailLogHtmlMarker } from '@/lib/kommunikation/types'
import { MARKE } from '@/lib/marke'
import { sendMail } from '@/lib/mail-service'
import { splitStrasseHausnummer } from '@/lib/kunde-stammdaten'
import {
  AKQUISE_SPALTEN,
  STAND_REIHE,
  standNachErgebnis,
  type AkquiseAktivitaet,
  WEB_ABSCHNITT_LABEL,
  type AkquiseStand,
  type AkquiseZeile,
} from '@/lib/akquise/model'

type Ok<T = object> = ({ ok: true } & T) | { ok: false; message: string }

function heute(): string {
  return new Date().toISOString().slice(0, 10)
}

function werName(user: { email?: string | null; user_metadata?: Record<string, unknown> }): string {
  const n = String(user.user_metadata?.name ?? '').trim()
  return n || user.email?.split('@')[0] || 'Team'
}

async function gate() {
  const g = await requireStaffAndServiceRole()
  return g
}

async function ladeEine(db: Awaited<ReturnType<typeof requireStaffAndServiceRole>> & { ok: true }, id: string) {
  const { data, error } = await db.db.from('akquise_verwaltungen').select(AKQUISE_SPALTEN).eq('id', id).maybeSingle()
  if (error) logDbError('akquise/actions:eine', error)
  return (data as AkquiseZeile | null) ?? null
}

async function aktivitaet(
  g: Awaited<ReturnType<typeof requireStaffAndServiceRole>> & { ok: true },
  verwaltungId: string,
  art: AkquiseAktivitaet['art'],
  extra: { ergebnis?: string | null; notiz?: string | null; emailLogId?: string | null } = {}
) {
  const { error } = await g.db.from('akquise_aktivitaeten').insert({
    verwaltung_id: verwaltungId,
    art,
    ergebnis: extra.ergebnis ?? null,
    notiz: extra.notiz ?? null,
    email_log_id: extra.emailLogId ?? null,
    erstellt_von: g.user.id,
    erstellt_von_name: werName(g.user),
  })
  if (error) logDbError('akquise/actions:aktivitaet', error)
}

async function aendern(
  g: Awaited<ReturnType<typeof requireStaffAndServiceRole>> & { ok: true },
  id: string,
  patch: Record<string, unknown>
): Promise<AkquiseZeile | null> {
  const { data, error } = await g.db
    .from('akquise_verwaltungen')
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq('id', id)
    .select(AKQUISE_SPALTEN)
    .maybeSingle()
  if (error) {
    logDbError('akquise/actions:aendern', error)
    return null
  }
  return (data as AkquiseZeile | null) ?? null
}

export async function ladeAkquise(): Promise<Ok<{ zeilen: AkquiseZeile[] }>> {
  const g = await gate()
  if (!g.ok) return g
  const alle: AkquiseZeile[] = []
  // In Blöcken laden (PostgREST liefert max. 1000 Zeilen je Abfrage)
  for (let von = 0; von < 10000; von += 1000) {
    const { data, error } = await g.db
      .from('akquise_verwaltungen')
      .select(AKQUISE_SPALTEN)
      .order('nr', { ascending: true, nullsFirst: false })
      .order('firma', { ascending: true })
      .range(von, von + 999)
    if (error) {
      logDbError('akquise/actions:laden', error)
      return { ok: false, message: 'Liste konnte nicht geladen werden.' }
    }
    alle.push(...((data ?? []) as AkquiseZeile[]))
    if (!data || data.length < 1000) break
  }
  return { ok: true, zeilen: alle }
}

export async function ladeAkquiseVerlauf(id: string): Promise<Ok<{ verlauf: AkquiseAktivitaet[] }>> {
  const g = await gate()
  if (!g.ok) return g
  const { data, error } = await g.db
    .from('akquise_aktivitaeten')
    .select('id, art, ergebnis, notiz, erstellt_von_name, created_at')
    .eq('verwaltung_id', id)
    .order('created_at', { ascending: false })
    .limit(100)
  if (error) {
    logDbError('akquise/actions:verlauf', error)
    return { ok: false, message: 'Verlauf konnte nicht geladen werden.' }
  }
  const verlauf = (data ?? []) as AkquiseAktivitaet[]

  // Lese-Historie: Zustellung, Öffnungen/Klicks (echt oder automatisch) und Website-Besuche
  const [zeile, ev, web] = await Promise.all([
    g.db.from('akquise_verwaltungen').select('mail_email_log_id').eq('id', id).maybeSingle(),
    g.db
      .from('akquise_mail_ereignisse')
      .select('id, typ, zeit, sekunden_nach_zustellung, automatisch, link')
      .eq('verwaltung_id', id)
      .order('zeit', { ascending: false })
      .limit(100),
    g.db
      .from('akquise_web_besuche')
      .select('id, beginn, sekunden, scroll_max, abschnitte, seiten, mit_einwilligung, automatisch')
      .eq('verwaltung_id', id)
      .order('beginn', { ascending: false })
      .limit(50),
  ])
  if (ev.error) logDbError('akquise/actions:verlauf-mail', ev.error)
  if (web.error) logDbError('akquise/actions:verlauf-web', web.error)
  const logId = (zeile.data as { mail_email_log_id: string | null } | null)?.mail_email_log_id
  const evListe = (ev.data ?? []) as Array<{ id: string; typ: string; zeit: string; sekunden_nach_zustellung: number | null; automatisch: boolean; link: string | null }>
  if (logId) {
    const { data: l } = await g.db.from('email_log').select('zugestellt_am, sent_at, created_at, oeffnungen').eq('id', logId).maybeSingle()
    const log = l as { zugestellt_am: string | null; sent_at: string | null; created_at: string; oeffnungen: number | null } | null
    if (log?.zugestellt_am) verlauf.push({ id: `zu-${logId}`, art: 'zugestellt', ergebnis: null, notiz: null, erstellt_von_name: null, created_at: log.zugestellt_am })
    // Öffnungen von vor der genauen Messung haben keinen Zeitpunkt – als Sammel-Eintrag zeigen
    const alt = Math.max(0, (log?.oeffnungen ?? 0) - evListe.filter((e) => e.typ === 'oeffnung').length)
    if (alt > 0) {
      const ersteEv = evListe.filter((e) => e.typ === 'oeffnung').sort((a, b) => (a.zeit < b.zeit ? -1 : 1))[0]
      const erste = ersteEv?.zeit
      const altAuto = Boolean(ersteEv?.automatisch)
      verlauf.push({
        id: `alt-${logId}`,
        art: altAuto ? 'auto' : 'gelesen',
        ergebnis: `${erste ? 'weitere ' : ''}${alt}×${altAuto ? ' automatisch' : ''}`,
        notiz: altAuto ? 'Uhrzeit nicht erfasst (vor Beginn der genauen Messung) – wie die erste Öffnung als Scanner eingeordnet' : 'Uhrzeit nicht erfasst (vor Beginn der genauen Messung)',
        erstellt_von_name: null,
        created_at: erste ? new Date(Date.parse(erste) + 1000).toISOString() : (log?.zugestellt_am ?? log?.sent_at ?? log?.created_at ?? new Date().toISOString()),
      })
    }
  }
  const dauer = (s: number | null) => (s == null ? '' : s < 120 ? `${s} Sek. nach Zustellung` : s < 7200 ? `${Math.round(s / 60)} Min. nach Zustellung` : `${Math.round(s / 3600)} Std. nach Zustellung`)
  // Echte Öffnungen/Klicks durchnummerieren (ältester = 1.)
  const nr = new Map<string, number>()
  for (const typ of ['oeffnung', 'klick']) {
    evListe
      .filter((e) => e.typ === typ && !e.automatisch)
      .sort((a, b) => (a.zeit < b.zeit ? -1 : 1))
      .forEach((e, i) => nr.set(e.id, i + 1))
  }
  for (const e of evListe) {
    const klick = e.typ === 'klick'
    const n = nr.get(e.id)
    verlauf.push({
      id: `ev-${e.id}`,
      art: e.automatisch ? 'auto' : klick ? 'klick' : 'gelesen',
      ergebnis: e.automatisch ? (klick ? 'Link automatisch aufgerufen' : 'automatisch geöffnet') : n ? `${n}. Mal` : null,
      notiz:
        [dauer(e.sekunden_nach_zustellung), klick && e.link ? `Link: ${e.link}` : '', e.automatisch ? 'Scanner oder Apple-Vorabladen – kein echtes Lesen' : '']
          .filter(Boolean)
          .join(' · ') || null,
      erstellt_von_name: null,
      created_at: e.zeit,
    })
  }
  for (const w of (web.data ?? []) as Array<{ id: string; beginn: string; sekunden: number; scroll_max: number; abschnitte: string[]; seiten: string[]; mit_einwilligung: boolean; automatisch: boolean }>) {
    if (w.automatisch) {
      verlauf.push({ id: `web-${w.id}`, art: 'auto', ergebnis: 'Website automatisch aufgerufen', notiz: 'Mail-Scanner hat den Link geprüft – kein echter Besuch', erstellt_von_name: null, created_at: w.beginn })
      continue
    }
    const teile = w.mit_einwilligung
      ? [
          w.sekunden ? `${w.sekunden >= 120 ? `${Math.round(w.sekunden / 60)} Min.` : `${w.sekunden} Sek.`} auf der Seite` : 'nur kurz',
          w.scroll_max ? `${w.scroll_max} % gescrollt` : '',
          w.abschnitte.length ? `gelesen: ${w.abschnitte.map((x) => WEB_ABSCHNITT_LABEL[x] ?? x).join(', ')}` : '',
          w.seiten.length > 1 ? `Seiten: ${w.seiten.join(', ')}` : '',
        ]
      : ['Dauer unbekannt (Cookies nicht zugestimmt)']
    verlauf.push({ id: `web-${w.id}`, art: 'website', ergebnis: null, notiz: teile.filter(Boolean).join(' · '), erstellt_von_name: null, created_at: w.beginn })
  }
  verlauf.sort((a, b) => (a.created_at < b.created_at ? 1 : -1))
  return { ok: true, verlauf }
}

/** Brief abhaken (heute) oder zurücknehmen — auch für mehrere auf einmal. */
export async function setzeBrief(ids: string[], verschickt: boolean): Promise<Ok<{ zeilen: AkquiseZeile[] }>> {
  const g = await gate()
  if (!g.ok) return g
  const zeilen: AkquiseZeile[] = []
  for (const id of ids) {
    const alt = await ladeEine(g, id)
    if (!alt) continue
    const patch: Record<string, unknown> = { brief_am: verschickt ? heute() : null }
    if (verschickt && alt.stand === 'offen') patch.stand = 'angeschrieben'
    // Häkchen zurück und sonst nichts passiert → wieder „Offen“
    if (!verschickt && alt.stand === 'angeschrieben' && !alt.mail_am && !alt.anrufe) patch.stand = 'offen'
    const neu = await aendern(g, id, patch)
    if (neu) zeilen.push(neu)
    await aktivitaet(g, id, 'brief', { notiz: verschickt ? 'Brief verschickt' : 'Brief-Häkchen zurückgenommen' })
  }
  return { ok: true, zeilen }
}

/** Mail ohne CRM-Versand abhaken (z. B. aus dem eigenen Postfach geschickt). */
export async function setzeMailAbgehakt(id: string, verschickt: boolean): Promise<Ok<{ zeile: AkquiseZeile }>> {
  const g = await gate()
  if (!g.ok) return g
  const alt = await ladeEine(g, id)
  if (!alt) return { ok: false, message: 'Nicht gefunden.' }
  const patch: Record<string, unknown> = { mail_am: verschickt ? heute() : null }
  if (verschickt && alt.stand === 'offen') patch.stand = 'angeschrieben'
  if (!verschickt && alt.stand === 'angeschrieben' && !alt.brief_am && !alt.anrufe) patch.stand = 'offen'
  const neu = await aendern(g, id, patch)
  if (!neu) return { ok: false, message: 'Speichern hat nicht geklappt.' }
  await aktivitaet(g, id, 'mail', { notiz: verschickt ? 'Mail abgehakt' : 'Mail-Häkchen zurückgenommen' })
  return { ok: true, zeile: neu }
}

export async function erfasseAnruf(
  id: string,
  input: { ergebnis: string; notiz: string; wiedervorlage: string | null }
): Promise<Ok<{ zeile: AkquiseZeile }>> {
  const g = await gate()
  if (!g.ok) return g
  const alt = await ladeEine(g, id)
  if (!alt) return { ok: false, message: 'Nicht gefunden.' }
  if (!input.ergebnis.trim()) return { ok: false, message: 'Bitte ein Ergebnis wählen.' }
  const neu = await aendern(g, id, {
    anrufe: (alt.anrufe ?? 0) + 1,
    zuletzt_angerufen_am: new Date().toISOString(),
    ergebnis: input.ergebnis,
    wiedervorlage: input.wiedervorlage || null,
    stand: standNachErgebnis(alt.stand, input.ergebnis),
  })
  if (!neu) return { ok: false, message: 'Speichern hat nicht geklappt.' }
  await aktivitaet(g, id, 'anruf', { ergebnis: input.ergebnis, notiz: input.notiz.trim() || null })
  return { ok: true, zeile: neu }
}

export async function setzeStand(id: string, stand: AkquiseStand): Promise<Ok<{ zeile: AkquiseZeile }>> {
  const g = await gate()
  if (!g.ok) return g
  if (!STAND_REIHE.includes(stand)) return { ok: false, message: 'Unbekannter Stand.' }
  const neu = await aendern(g, id, { stand })
  if (!neu) return { ok: false, message: 'Speichern hat nicht geklappt.' }
  await aktivitaet(g, id, 'stand', { ergebnis: stand })
  return { ok: true, zeile: neu }
}

export async function speichereNotiz(id: string, notiz: string): Promise<Ok<{ zeile: AkquiseZeile }>> {
  const g = await gate()
  if (!g.ok) return g
  if (!notiz.trim()) return { ok: false, message: 'Notiz ist leer.' }
  await aktivitaet(g, id, 'notiz', { notiz: notiz.trim() })
  const neu = await aendern(g, id, {})
  if (!neu) return { ok: false, message: 'Speichern hat nicht geklappt.' }
  return { ok: true, zeile: neu }
}

const STAMM_FELDER = [
  'firma',
  'ansprechpartner',
  'email',
  'telefon',
  'website',
  'strasse',
  'plz',
  'ort',
  'instagram',
  'facebook',
  'linkedin',
  'typ',
  'groesse',
  'welle',
  'wiedervorlage',
  'hinweis',
] as const
export type AkquiseStammInput = Partial<Record<(typeof STAMM_FELDER)[number], string>>

export async function speichereAkquiseStamm(id: string, input: AkquiseStammInput): Promise<Ok<{ zeile: AkquiseZeile }>> {
  const g = await gate()
  if (!g.ok) return g
  const patch: Record<string, unknown> = {}
  for (const k of STAMM_FELDER) {
    if (!(k in input)) continue
    const v = String(input[k] ?? '').trim()
    patch[k] = v || null
  }
  if ('firma' in patch && !patch.firma) return { ok: false, message: 'Firma darf nicht leer sein.' }
  if (patch.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(patch.email))) return { ok: false, message: 'E-Mail-Adresse prüfen.' }
  if ('groesse' in patch) patch.groesse_geschaetzt = false
  if ('welle' in patch && !patch.welle) patch.welle = 'offen'
  const neu = await aendern(g, id, patch)
  if (!neu) return { ok: false, message: 'Speichern hat nicht geklappt.' }
  return { ok: true, zeile: neu }
}

/* ---------- Mail ---------- */

export type AkquiseMailVorlage = { id: string; name: string; betreff: string; body_text: string }

export async function ladeAkquiseMailVorlagen(): Promise<Ok<{ vorlagen: AkquiseMailVorlage[] }>> {
  const g = await gate()
  if (!g.ok) return g
  const { data, error } = await g.db
    .from('kommunikation_mail_vorlagen')
    .select('id, name, betreff, body_text')
    .eq('kontext_typ', 'akquise')
    .order('sort_order')
    .order('name')
  if (error) {
    logDbError('akquise/actions:vorlagen', error)
    return { ok: false, message: 'Vorlagen konnten nicht geladen werden.' }
  }
  return { ok: true, vorlagen: (data ?? []) as AkquiseMailVorlage[] }
}

export async function speichereAkquiseMailVorlage(input: { name: string; betreff: string; body_text: string }): Promise<Ok> {
  const g = await gate()
  if (!g.ok) return g
  if (!input.name.trim()) return { ok: false, message: 'Name fehlt.' }
  const { error } = await g.db.from('kommunikation_mail_vorlagen').insert({
    name: input.name.trim(),
    kontext_typ: 'akquise',
    betreff: input.betreff.trim(),
    body_text: input.body_text,
    sort_order: 50,
  })
  if (error) {
    logDbError('akquise/actions:vorlage-speichern', error)
    return { ok: false, message: 'Vorlage konnte nicht gespeichert werden.' }
  }
  return { ok: true }
}

const AKQ_TEXT = '#3B4A5E'
const AKQ_LEISE = '#7A8699'
const AKQ_SCHRIFT = "Manrope,'Helvetica Neue',Arial,Helvetica,sans-serif"

function escHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

/** „Herr Schober“ / „Frau Steudle“ aus dem Ansprechpartner-Feld → persönliche Anrede, sonst neutral. */
function akquiseAnrede(z: AkquiseZeile): string {
  const erster = z.ansprechpartner?.split(',')[0]?.trim() ?? ''
  return /^(Herr|Frau)\s+\S/.test(erster) ? `Guten Tag ${escHtml(erster)},` : 'Guten Tag,'
}

/** Kurzer Absender-Block unter Akquise-Mails: Name, Anschrift, Kontakt — nur das Nötigste. */
function akquiseImpressumHtml(): string {
  const f = MARKE.firma
  const web = f.website.replace(/^https?:\/\//, '')
  return `<p style="font-size:12px;color:${AKQ_LEISE};margin:14px 0 0;line-height:1.55;font-family:${AKQ_SCHRIFT};">${escHtml(MARKE.name)}<br/>${escHtml(`${f.strasse} ${f.hausnummer}`)}, ${escHtml(`${f.plz} ${f.ort}`)}<br/>Telefon ${escHtml(f.telefon)} · <a href="mailto:${escHtml(f.email)}" style="color:${AKQ_LEISE};">${escHtml(f.email)}</a> · <a href="https://${escHtml(web)}" style="color:${AKQ_LEISE};">${escHtml(web)}</a></p>`
}

/**
 * Knopf zur Website (mit UTM). Mit `webToken` persönlicher Link (?t=…): Die Website ordnet den Besuch
 * der Verwaltung zu (Interesse-Signal). Kopie und Vorschau bekommen keinen Token, damit eigene Klicks nicht zählen.
 */
function akquiseWebsiteKnopf(webToken?: string): string {
  const url = `https://${MARKE.websiteHost}/?utm_source=akquise&utm_medium=email&utm_campaign=erstkontakt${webToken ? `&t=${encodeURIComponent(webToken)}` : ''}`
  return `<table cellpadding="0" cellspacing="0" role="presentation" style="margin:20px 0 4px;"><tr><td style="background:#0B1F3A;border-radius:10px;"><a href="${url}" style="display:inline-block;padding:12px 22px;font-size:15px;font-weight:700;color:#FFFFFF;text-decoration:none;font-family:${AKQ_SCHRIFT};">So arbeiten wir – zur Website</a></td></tr></table>`
}

async function akquiseMailHtml(z: AkquiseZeile, bodyHtml: string, emailLogId?: string, webToken?: string) {
  const branding = await getMailBranding()
  const absatz = `font-size:15px;color:${AKQ_TEXT};line-height:1.6;font-family:${AKQ_SCHRIFT};`
  const inhalt = plainTextToMailParagraphs(bodyHtml)
  const content = [
    emailLogId ? emailLogHtmlMarker(emailLogId) : '',
    `<div style="${absatz}">`,
    `<p style="margin:0 0 12px;">${akquiseAnrede(z)}</p>`,
    inhalt,
    akquiseWebsiteKnopf(webToken),
    `<p style="margin:16px 0 0;">Viele Grüße<br/><strong>${escHtml(MARKE.team)}</strong></p>`,
    `</div>`,
  ].join('')
  return mailHtmlBase(content, '', branding, undefined, {
    anrede: 'sie',
    skipMeinBaerenwaldPs: true,
    fussHtml: akquiseImpressumHtml(),
  })
}

/** Kurzer, nicht erratbarer Token je Verwaltung für den Website-Link (bleibt bei weiteren Mails gleich). */
async function akquiseWebToken(
  g: Awaited<ReturnType<typeof requireStaffAndServiceRole>> & { ok: true },
  id: string
): Promise<string | null> {
  const { data, error } = await g.db.from('akquise_verwaltungen').select('web_token').eq('id', id).maybeSingle()
  if (error) logDbError('akquise/actions:web-token', error)
  const vorhanden = (data as { web_token: string | null } | null)?.web_token
  if (vorhanden) return vorhanden
  const token = randomBytes(9).toString('base64url')
  const { error: e2 } = await g.db.from('akquise_verwaltungen').update({ web_token: token }).eq('id', id)
  if (e2) {
    logDbError('akquise/actions:web-token-speichern', e2)
    return null
  }
  return token
}

export async function vorschauAkquiseMail(id: string, bodyHtml: string): Promise<Ok<{ html: string }>> {
  const g = await gate()
  if (!g.ok) return g
  const z = await ladeEine(g, id)
  if (!z) return { ok: false, message: 'Nicht gefunden.' }
  return { ok: true, html: await akquiseMailHtml(z, bodyHtml) }
}

export async function sendeAkquiseMail(
  id: string,
  input: { an: string; betreff: string; bodyHtml: string; vorlageId?: string | null }
): Promise<Ok<{ zeile: AkquiseZeile }>> {
  const g = await gate()
  if (!g.ok) return g
  const z = await ladeEine(g, id)
  if (!z) return { ok: false, message: 'Nicht gefunden.' }
  const an = input.an.trim()
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(an)) return { ok: false, message: 'Bitte eine gültige E-Mail-Adresse angeben.' }
  if (!input.betreff.trim()) return { ok: false, message: 'Betreff fehlt.' }
  if (!input.bodyHtml.replace(/<[^>]+>/g, '').trim()) return { ok: false, message: 'Nachricht fehlt.' }
  const emailLogId = randomUUID()
  const webToken = await akquiseWebToken(g, z.id)
  const r = await sendMail({
    typ: 'freitext_akquise',
    an,
    anName: z.firma,
    betreff: input.betreff.trim(),
    html: await akquiseMailHtml(z, input.bodyHtml, emailLogId, webToken ?? undefined),
    kontextTyp: 'akquise',
    emailLogId,
  })
  if (!r.success) return { ok: false, message: r.error ?? 'Versand fehlgeschlagen.' }
  const patch: Record<string, unknown> = {
    mail_am: heute(),
    mail_email_log_id: r.emailLogId ?? emailLogId,
    mail_status: 'gesendet',
    mail_oeffnungen: 0,
    mail_klicks: 0,
  }
  if (!z.email) patch.email = an
  if (z.stand === 'offen') patch.stand = 'angeschrieben'
  // Vorlage merken (Auswertung je Vorlage); ohne Vorlage = frei geschrieben
  patch.mail_vorlage_id = null
  patch.mail_vorlage_name = null
  if (input.vorlageId) {
    const { data: v } = await g.db.from('kommunikation_mail_vorlagen').select('id, name').eq('id', input.vorlageId).maybeSingle()
    if (v) {
      patch.mail_vorlage_id = (v as { id: string }).id
      patch.mail_vorlage_name = (v as { name: string }).name
    }
  }
  const neu = await aendern(g, id, patch)
  await aktivitaet(g, id, 'mail', { notiz: `${input.betreff.trim()} · an ${an}`, emailLogId: r.emailLogId ?? emailLogId })
  return neu ? { ok: true, zeile: neu } : { ok: false, message: 'Mail gesendet, Häkchen konnte nicht gesetzt werden.' }
}

/* ---------- Kunde ---------- */

export async function akquiseAlsKunde(id: string): Promise<Ok<{ kundeId: string; zeile: AkquiseZeile }>> {
  const g = await gate()
  if (!g.ok) return g
  const z = await ladeEine(g, id)
  if (!z) return { ok: false, message: 'Nicht gefunden.' }
  if (z.kunde_id) return { ok: true, kundeId: z.kunde_id, zeile: z }
  const { strasse, hausnummer } = splitStrasseHausnummer(z.strasse ?? '')
  const r = await saveKunde({
    typ: 'hausverwaltung',
    name: z.firma,
    strasse: strasse || null,
    hausnummer,
    plz: z.plz,
    ort: z.ort,
    telefon: z.telefon,
    email: z.email,
    webseite: z.website,
    ansprechpartner: z.ansprechpartner,
    quelle: 'Akquise',
    stammPflicht: false,
  })
  if (!r.ok) return r
  const neu = await aendern(g, id, { kunde_id: r.id, stand: 'kunde' })
  await aktivitaet(g, id, 'stand', { ergebnis: 'kunde', notiz: 'Als Kunde angelegt' })
  revalidatePath('/kunden')
  return neu ? { ok: true, kundeId: r.id, zeile: neu } : { ok: false, message: 'Kunde angelegt, Verknüpfung fehlgeschlagen.' }
}
