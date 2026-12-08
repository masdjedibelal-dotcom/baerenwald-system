import { antwortAdresseFuer } from '@/lib/kommunikation/antwort-adresse'
import { randomUUID } from 'crypto'
import { Resend } from 'resend'
import { cache } from 'react'
import { KUNDE_MAIL_BCC, MARKE_MAIL_BCC_IMMER } from '@/lib/mail-constants'
import { rewriteMailLogoUrlsToHosted } from '@/lib/mail/mail-logo-inline'
import { type MailInlineLogoAttachment } from '@/lib/mail/mail-logo-inline.server'
import { createClient } from '@/lib/supabase-server'
import 'server-only'

import { insertEmailLogRow } from '@/lib/kommunikation/insert-email-log'
import {
  isMailCatcherActive,
  logMailCatch,
  newMailCatcherId,
} from '@/lib/mail/mail-catcher'
import { htmlToPlainText } from '@/lib/mail/html-to-plain-text'
import { funktionAn, MARKE } from '@/lib/marke'
import { MAIL_PORTAL_PS_ENDE, MAIL_PORTAL_PS_START } from '@/lib/mail-templates'

function getResend() {
  const key = process.env.RESEND_API_KEY
  if (!key) return null
  return new Resend(key)
}

const FROM_DEFAULT =
  process.env.RESEND_FROM_EMAIL ?? `${MARKE.nameLang} <info@${MARKE.websiteHost}>`
const FROM_ANFRAGEN =
  process.env.RESEND_FROM_ANFRAGEN ?? `${MARKE.nameLang} <anfragen@${MARKE.websiteHost}>`

/** Kunden-Mails: automatische BCC-Kopie ans interne Postfach. */
const KUNDE_MAIL_BCC_TYPEN = new Set([
  'angebot',
  'angebot_nachfass',
  'auftragsbestaetigung',
  'update_hinweis',
  'projekt_update',
  'bautagebuch',
  'rechnung',
  'zahlungsbestaetigung',
  'zahlungserinnerung',
  'abnahmeprotokoll',
  'abschlussdokumentation',
  'anfrage_bestaetigung',
  'besichtigung_termin',
  'nachtrag',
  'freitext_anfrage',
  'freitext_angebot',
  'freitext_auftrag',
  'freitext_rechnung',
  'freitext_kunde',
  'regie_information',
])

export interface SendMailOptions {
  typ: string
  /** Ein oder mehrere Empfänger (Resend „to“). */
  an: string | string[]
  anName?: string | null
  /** Optionale CC-Empfänger (sichtbar für alle). */
  cc?: string | string[]
  /** Optionale BCC; leeres Array deaktiviert die Auto-BCC für diesen Versand. */
  bcc?: string | string[]
  betreff: string
  html: string
  /** Optionaler Plain-Text; sonst automatisch aus HTML. */
  text?: string
  /** Optional: Resend „from“ (Domain muss bei Resend verifiziert sein). */
  from?: string
  pdfBuffer?: Buffer | Uint8Array
  pdfName?: string
  /** Weitere PDF-Anhänge vor dem Haupt-PDF (Reihenfolge bleibt erhalten). */
  extraPdfAttachments?: { filename: string; content: Buffer | Uint8Array }[]
  kundeId?: string | null
  leadId?: string | null
  angebotId?: string | null
  auftragId?: string | null
  rechnungId?: string | null
  kontextTyp?: string | null
  richtung?: 'gesendet' | 'empfangen'
  vonEmail?: string | null
  inReplyToLogId?: string | null
  internetMessageId?: string | null
  /** Feste ID für email_log (z. B. Tracking-Marker in HTML). */
  emailLogId?: string
  /** Antworten an diese Adresse (z. B. Auftragsadresse der Verwaltung → landet im CRM). */
  replyTo?: string
  /** Zusätzliche Header, z. B. In-Reply-To/References für Antworten im selben Verlauf. */
  headers?: Record<string, string>
  /** Anhänge per URL (Resend lädt sie selbst), z. B. weitergeleitete Kunden-Anhänge. */
  anhangUrls?: { filename: string; path: string }[]
}

function normalizeRecipients(list?: string | string[]): string[] | undefined {
  if (list === undefined) return undefined
  const normalized = (Array.isArray(list) ? list : [list]).map((s) => s.trim()).filter(Boolean)
  return normalized.length ? normalized : undefined
}

/** Ohne Inhaber-Kopie: Passwort-Mails (Anmelde-Links); Akquise, weil die Kopie sonst als „geöffnet/geklickt“ mitzählt. */
const OHNE_BCC_IMMER_TYPEN = new Set(['crm_password_reset', 'freitext_akquise'])

function resolveBccBasis(opts: SendMailOptions): string[] | undefined {
  if (opts.bcc !== undefined) {
    return normalizeRecipients(opts.bcc)
  }
  if (!KUNDE_MAIL_BCC_TYPEN.has(opts.typ)) return undefined
  return [KUNDE_MAIL_BCC]
}

function resolveBcc(opts: SendMailOptions): string[] | undefined {
  const basis = resolveBccBasis(opts) ?? []
  const immer = OHNE_BCC_IMMER_TYPEN.has(opts.typ) ? [] : MARKE_MAIL_BCC_IMMER
  const empfaenger = new Set((Array.isArray(opts.an) ? opts.an : [opts.an]).map((x) => x.trim().toLowerCase()))
  const alle = [...basis, ...immer].filter((x, i, arr) => !empfaenger.has(x.toLowerCase()) && arr.findIndex((y) => y.toLowerCase() === x.toLowerCase()) === i)
  return alle.length ? alle : undefined
}

async function resolveGesendetVon(): Promise<string | null> {
  return getAuthUserIdCached()
}

const getAuthUserIdCached = cache(async (): Promise<string | null> => {
  try {
    const supabase = createClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()
    return user?.id ?? null
  } catch {
    return null
  }
})

function toBase64AttachmentContent(content: Buffer | Uint8Array | string): string {
  if (typeof content === 'string') return content
  return Buffer.from(content).toString('base64')
}

function mergeAttachments(
  pdf?: { filename: string; content: Buffer | Uint8Array },
  inlineLogos?: MailInlineLogoAttachment[],
  extraPdfs?: { filename: string; content: Buffer | Uint8Array }[]
) {
  const list: Array<{
    filename: string
    content: string
    contentId?: string
    contentType?: string
    contentDisposition?: 'inline' | 'attachment'
  }> = []
  for (const logo of inlineLogos ?? []) {
    list.push({
      filename: logo.filename,
      content: toBase64AttachmentContent(logo.content),
      contentId: logo.contentId,
      contentType: logo.contentType,
      contentDisposition: 'inline',
    })
  }
  for (const extra of extraPdfs ?? []) {
    list.push({
      filename: extra.filename,
      content: toBase64AttachmentContent(extra.content),
      contentType: 'application/pdf',
    })
  }
  if (pdf) {
    list.push({
      filename: pdf.filename,
      content: toBase64AttachmentContent(pdf.content),
      contentType: 'application/pdf',
    })
  }
  return list.length ? list : undefined
}

/** Portal-P.S. entfernen, wenn Empfänger eine Verwaltung ohne Arbeitsplatz ist (nur TEO; ohne Spalte → unverändert). */
async function ohnePortalHinweisFuerHvOhneArbeitsplatz(html: string, opts: SendMailOptions): Promise<string> {
  if (!funktionAn('hvWorkflow') || !html.includes(MAIL_PORTAL_PS_START)) return html
  try {
    const { supabaseAdmin } = await import('@/lib/supabase-admin')
    let orgId: string | null = null
    if (opts.leadId) {
      const { data } = await supabaseAdmin.from('leads').select('auftraggeber_kunde_id').eq('id', opts.leadId).maybeSingle()
      orgId = (data as { auftraggeber_kunde_id?: string | null } | null)?.auftraggeber_kunde_id ?? null
    }
    const ids = [orgId, opts.kundeId].filter((x): x is string => Boolean(x))
    if (!ids.length) return html
    const { data, error } = await supabaseAdmin
      .from('kunden')
      .select('id, arbeitsplatz_aktiv, portal_modus')
      .in('id', ids)
    if (error || !data) return html
    const ohne = (data as { arbeitsplatz_aktiv?: boolean | null; portal_modus?: string | null }[]).some(
      (k) => k.portal_modus === 'organisation' && k.arbeitsplatz_aktiv === false
    )
    if (!ohne) return html
    const re = new RegExp(`${MAIL_PORTAL_PS_START}[\\s\\S]*?${MAIL_PORTAL_PS_ENDE}`, 'g')
    return html.replace(re, '')
  } catch {
    return html
  }
}

export async function sendMail(
  opts: SendMailOptions
): Promise<{ success: boolean; error?: string; resendId?: string | null; emailLogId?: string | null }> {
  // Kunden-Mails: Antwort an antwort+<log-id>@Eingangsdomain → Antwort landet automatisch im Vorgang
  if (!opts.replyTo?.trim() && KUNDE_MAIL_BCC_TYPEN.has(opts.typ)) {
    const logId = opts.emailLogId ?? randomUUID()
    const antwortAn = antwortAdresseFuer(logId)
    if (antwortAn) opts = { ...opts, emailLogId: logId, replyTo: antwortAn }
  }
  // Logos als HTTPS (baerenwaldmuenchen.de) — kein CID-Anhang (Apple-Mail-Büroklammer).
  // TEO: Verwaltung ohne Arbeitsplatz bekommt keinen Portal-Hinweis (P.S.) — sie arbeitet per E-Mail.
  const html = await ohnePortalHinweisFuerHvOhneArbeitsplatz(rewriteMailLogoUrlsToHosted(opts.html), opts)
  const text = (opts.text?.trim() || htmlToPlainText(html)).trim() || undefined
  const inlineLogos: MailInlineLogoAttachment[] = []

  if (opts.pdfBuffer && opts.pdfBuffer.byteLength === 0) {
    const msg = 'PDF-Anhang ist leer — Versand abgebrochen'
    await logMailError(opts, msg)
    return { success: false, error: msg }
  }

  const attachments = mergeAttachments(
    opts.pdfBuffer
      ? { filename: opts.pdfName ?? 'dokument.pdf', content: opts.pdfBuffer }
      : undefined,
    inlineLogos,
    opts.extraPdfAttachments
  )

  const fromAddr =
    opts.from ??
    (opts.typ === 'angebot' || opts.typ === 'handwerker_anfrage' || opts.typ === 'handwerker_formular'
      ? FROM_ANFRAGEN
      : FROM_DEFAULT)
  const cc = normalizeRecipients(opts.cc)
  const bcc = resolveBcc(opts)
  const to = Array.isArray(opts.an) ? opts.an : [opts.an]

  if (isMailCatcherActive()) {
    const catchId = newMailCatcherId()
    logMailCatch('crm-sendMail', {
      catchId,
      typ: opts.typ,
      to,
      cc: cc ?? null,
      bcc: bcc ?? null,
      from: fromAddr,
      betreff: opts.betreff,
      hasPdf: Boolean(opts.pdfBuffer),
      attachmentCount: attachments?.length ?? 0,
      kundeId: opts.kundeId ?? null,
      leadId: opts.leadId ?? null,
      auftragId: opts.auftragId ?? null,
      rechnungId: opts.rechnungId ?? null,
    })
    try {
      const gesendetVon = await resolveGesendetVon()
      const ccJoined = cc?.join(', ') ?? null
      const insertRow: Record<string, unknown> = {
        typ: opts.typ,
        an_email: to.join(', '),
        an_name: opts.anName ?? null,
        betreff: opts.betreff,
        inhalt_html: html,
        status: 'gesendet',
        kunde_id: opts.kundeId ?? null,
        lead_id: opts.leadId ?? null,
        angebot_id: opts.angebotId ?? null,
        auftrag_id: opts.auftragId ?? null,
        rechnung_id: opts.rechnungId ?? null,
        gesendet_von: gesendetVon,
        resend_id: catchId,
        anhang_dateiname:
          opts.pdfName ??
          opts.extraPdfAttachments?.[0]?.filename ??
          attachments?.find((a) => a.contentType === 'application/pdf')?.filename ??
          attachments?.[0]?.filename ??
          null,
        kontext_typ: opts.kontextTyp ?? null,
        richtung: opts.richtung ?? 'gesendet',
        cc_email: ccJoined,
        von_email: opts.vonEmail ?? null,
        in_reply_to_log_id: opts.inReplyToLogId ?? null,
        internet_message_id: opts.internetMessageId ?? null,
      }
      if (opts.emailLogId) insertRow.id = opts.emailLogId
      const { id: loggedId, error: logErr } = await insertEmailLogRow(insertRow)
      if (!loggedId && !opts.emailLogId) {
        const msg = logErr ?? 'email_log Insert fehlgeschlagen (Catcher)'
        await logMailError(opts, msg)
        return { success: false, error: msg }
      }
      return { success: true, resendId: catchId, emailLogId: loggedId ?? opts.emailLogId ?? null }
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e)
      await logMailError(opts, msg)
      return { success: false, error: msg }
    }
  }

  const resend = getResend()
  if (!resend) {
    const msg = 'RESEND_API_KEY fehlt'
    await logMailError(opts, msg)
    return { success: false, error: msg }
  }

  try {
    const result = await resend.emails.send({
      from: fromAddr,
      to,
      ...(cc ? { cc } : {}),
      ...(bcc ? { bcc } : {}),
      subject: opts.betreff,
      html,
      ...(text ? { text } : {}),
      ...(opts.replyTo?.trim() ? { replyTo: opts.replyTo.trim() } : {}),
      ...(opts.headers && Object.keys(opts.headers).length ? { headers: opts.headers } : {}),
      attachments: opts.anhangUrls?.length ? [...(attachments ?? []), ...opts.anhangUrls] : attachments,
    })

    if (result.error) {
      await logMailError(opts, result.error.message)
      return { success: false, error: result.error.message }
    }

    const gesendetVon = await resolveGesendetVon()
    const resendId = result.data?.id ?? null

    const ccJoined = cc?.join(', ') ?? null
    const insertRow: Record<string, unknown> = {
      typ: opts.typ,
      an_email: to.join(', '),
      an_name: opts.anName ?? null,
      betreff: opts.betreff,
      inhalt_html: html,
      status: 'gesendet',
      kunde_id: opts.kundeId ?? null,
      lead_id: opts.leadId ?? null,
      angebot_id: opts.angebotId ?? null,
      auftrag_id: opts.auftragId ?? null,
      rechnung_id: opts.rechnungId ?? null,
      gesendet_von: gesendetVon,
      resend_id: resendId,
      anhang_dateiname:
        opts.pdfName ??
        opts.extraPdfAttachments?.[0]?.filename ??
        attachments?.find((a) => a.contentType === 'application/pdf')?.filename ??
        attachments?.[0]?.filename ??
        null,
      kontext_typ: opts.kontextTyp ?? null,
      richtung: opts.richtung ?? 'gesendet',
      cc_email: ccJoined,
      von_email: opts.vonEmail ?? null,
      in_reply_to_log_id: opts.inReplyToLogId ?? null,
      internet_message_id: opts.internetMessageId ?? null,
    }
    if (opts.emailLogId) insertRow.id = opts.emailLogId

    const { id: loggedId, error: logErr } = await insertEmailLogRow(insertRow)
    if (!loggedId && !opts.emailLogId) {
      const msg = logErr ?? 'email_log Insert fehlgeschlagen'
      await logMailError(opts, msg)
      return { success: false, error: msg, resendId }
    }

    return { success: true, resendId, emailLogId: loggedId ?? opts.emailLogId ?? null }
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e)
    await logMailError(opts, msg)
    return { success: false, error: msg }
  }
}

async function logMailError(opts: SendMailOptions, message: string) {
  const gesendetVon = await resolveGesendetVon()
  const toErr = Array.isArray(opts.an) ? opts.an.join(', ') : opts.an
  const ccErr = normalizeRecipients(opts.cc)?.join(', ') ?? null
  const errRow: Record<string, unknown> = {
    typ: opts.typ,
    an_email: toErr,
    an_name: opts.anName ?? null,
    betreff: opts.betreff,
    inhalt_html: opts.html,
    status: 'fehler',
    fehler_nachricht: message,
    kunde_id: opts.kundeId ?? null,
    lead_id: opts.leadId ?? null,
    angebot_id: opts.angebotId ?? null,
    auftrag_id: opts.auftragId ?? null,
    rechnung_id: opts.rechnungId ?? null,
    gesendet_von: gesendetVon,
    anhang_dateiname: opts.pdfName ?? (opts.pdfBuffer ? 'dokument.pdf' : null),
    kontext_typ: opts.kontextTyp ?? null,
    richtung: opts.richtung ?? 'gesendet',
    cc_email: ccErr,
    von_email: opts.vonEmail ?? null,
    in_reply_to_log_id: opts.inReplyToLogId ?? null,
  }
  if (opts.emailLogId) errRow.id = opts.emailLogId
  await insertEmailLogRow(errRow)
}
