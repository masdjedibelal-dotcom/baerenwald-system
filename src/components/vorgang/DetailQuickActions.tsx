'use client'

import type { DokFuer } from '@/components/ui/DokFuerWahl'
import { uploadVorbereiten } from '@/lib/upload-grenze'
import { MockTextarea } from '@/components/mock-ui/MockForm'
import { MockSegment } from '@/components/mock-ui'
import { DOKUMENT_ARTEN,DOKUMENT_ART_LABEL,type DokumentArt } from '@/lib/types'
import { logDbError } from '@/lib/errors/log-db-error'
import { useCallback,useEffect,useRef,useState,type ReactNode } from 'react'
import { EditorSheet } from '@/components/surfaces/EditorSheet'
import { toast } from '@/components/ui/app-toast'
import { actionBusy } from '@/components/ui/action-busy'
import { addLeadNotizRow } from '@/app/(dashboard)/anfragen/actions'
import { insertLeadDokument } from '@/app/(dashboard)/anfragen/dokumente-actions'
import { updateAuftragNotizen } from '@/app/(dashboard)/auftraege/actions'
import { createAuftragDokumentEintrag } from '@/app/(dashboard)/auftraege/dokumente-actions'
import { addKundenNotiz } from '@/app/actions/kunden'
import { insertKundeDokument } from '@/app/(dashboard)/kunden/dokumente-actions'
import {
insertPartnerDokument,
updateHandwerkerNotizen,
} from '@/app/(dashboard)/handwerker/actions'
import { INDIVIDUELL_TYP_SLUG } from '@/lib/handwerker/compliance-katalog'
import { createClient } from '@/lib/supabase'
import type { QuickBarAction } from '@/components/vorgang/DetailQuickBar'
import { TOAST } from '@/lib/copy'
import { useFieldErrors } from '@/lib/validation/form-schema'
import { useRouter } from 'next/navigation'
import { useWhatsAppStatus } from '@/components/whatsapp/useWhatsAppStatus'
import { nachrichtenHref,type WaZielSchluessel } from '@/lib/whatsapp/schluessel'

const DOC_ACCEPT =
  '.pdf,.jpg,.jpeg,.png,.webp,application/pdf,image/jpeg,image/png,image/webp'

const PARTNER_DOCS_BUCKET = 'partner-dokumente'

function telHref(raw: string) {
  return `tel:${raw.replace(/\s/g, '')}`
}

function mailHref(raw: string) {
  return `mailto:${raw.trim()}`
}

function safeFileName(name: string): string {
  return name.replace(/[^\w.\-äöüÄÖÜß]+/gi, '_').slice(0, 120) || 'datei'
}

export type DetailQuickNotizTarget =
  | { kind: 'lead'; leadId: string }
  | { kind: 'auftrag'; auftragId: string; initial?: string }
  | { kind: 'kunde'; kundeId: string }
  | { kind: 'handwerker'; handwerkerId: string; initial?: string }

export type DetailQuickDokumentTarget =
  | { kind: 'lead'; leadId: string }
  | { kind: 'auftrag'; auftragId: string }
  | { kind: 'kunde'; kundeId: string }
  | { kind: 'handwerker'; handwerkerId: string }

/**
 * Mobil-Schnellaktionen: Anrufen / Mail / Notiz-Sheet / Dokument-Upload — ohne Tab-Wechsel.
 */
export function useDetailQuickActions({
  telefon,
  email,
  notiz,
  dokument,
  whatsapp,
  onSaved,
}: {
  telefon?: string | null
  email?: string | null
  /** Sprung in den Chat im Postfach „Nachrichten“ (nur wenn WhatsApp sichtbar) */
  whatsapp?: WaZielSchluessel | null
  notiz?: DetailQuickNotizTarget | null
  dokument?: DetailQuickDokumentTarget | null
  onSaved?: () => void
}): { quickBar: QuickBarAction[]; sheets: ReactNode } {
  const { fieldErrors, applyFieldErrors } = useFieldErrors()
  const router = useRouter()
  const wa = useWhatsAppStatus()
  const [notizOpen, setNotizOpen] = useState(false)
  const [notizText, setNotizText] = useState('')
  const [pending, setPending] = useState(false)
  const [uploading, setUploading] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)
  /** Vorgangs-Dokumente: nach der Dateiauswahl die Art abfragen (mobil gibt es keine Art-Leiste mehr) */
  const [artFiles, setArtFiles] = useState<File[] | null>(null)
  const [uploadArt, setUploadArt] = useState<DokumentArt>('sonstiges')
  /** Pflichtwahl beim Upload: intern oder für den Kunden (keine Vorauswahl) */
  const [uploadFuer, setUploadFuer] = useState<DokFuer | null>(null)

  /** Nur beim Öffnen leeren: `notiz` ist bei jedem Render ein neues Objekt (Hook im Eltern-Client),
   *  als Abhängigkeit hätte es den Text bei jedem Tastendruck zurückgesetzt. */
  useEffect(() => {
    if (notizOpen) setNotizText('')
  }, [notizOpen])

  const openPhone = useCallback(() => {
    const t = telefon?.trim()
    if (!t) return
    window.location.href = telHref(t)
  }, [telefon])

  const openMail = useCallback(() => {
    const e = email?.trim()
    if (!e) return
    window.location.href = mailHref(e)
  }, [email])

  const saveNotiz = useCallback(() => {
    if (!notiz || pending) return
    const text = notizText.trim()
    if (!text) {
      applyFieldErrors({ _form: TOAST.bitte_notiz_eingeben })
      return
    }
    setPending(true)
    void actionBusy
      .run('Notiz wird gespeichert…', async () => {
        if (notiz.kind === 'lead') {
          const r = await addLeadNotizRow(notiz.leadId, text)
          if (!r.ok) {
            toast.systemError(r)
            throw new Error(r.message)
          }
        } else if (notiz.kind === 'kunde') {
          const r = await addKundenNotiz(notiz.kundeId, text)
          if (!r.ok) {
            toast.systemError(r)
            throw new Error(r.message)
          }
        } else if (notiz.kind === 'handwerker') {
          const next = notiz.initial?.trim()
            ? `${notiz.initial.trim()}\n\n${text}`
            : text
          const r = await updateHandwerkerNotizen(notiz.handwerkerId, next)
          if (!r.ok) {
            toast.systemError(r)
            throw new Error(r.message)
          }
        } else {
          const next = notiz.initial?.trim()
            ? `${notiz.initial.trim()}\n\n${text}`
            : text
          const r = await updateAuftragNotizen(notiz.auftragId, next)
          if (!r.ok) {
            toast.systemError(r)
            throw new Error(r.message)
          }
        }
        toast.success(TOAST.notiz_gespeichert)
        setNotizOpen(false)
        setNotizText('')
        onSaved?.()
      })
      .finally(() => setPending(false))
  }, [notiz, notizText, onSaved, pending])

  const uploadFiles = useCallback(
    async (files: FileList | File[], art?: DokumentArt, fuer?: DokFuer | null) => {
      if (!dokument || uploading) return
      const fuerKunde = fuer === 'kunde'
      const roh = Array.from(files).slice(0, 5)
      if (!roh.length) return
      // Fotos verkleinern, Größe prüfen (Netlify nimmt nur ~4,5 MB je Upload an)
      const vor = await uploadVorbereiten(roh)
      if (!vor.ok) {
        toast.error(vor.error)
        return
      }
      const list = vor.files
      setUploading(true)
      try {
        await actionBusy.run(
          list.length === 1 ? 'Dokument wird hochgeladen…' : 'Dokumente werden hochgeladen…',
          async () => {
            if (dokument.kind === 'lead') {
              for (const file of list) {
                const fd = new FormData()
                fd.set('file', file)
                fd.set('filename', file.name)
                const res = await fetch(`/api/anfragen/${dokument.leadId}/dokument/upload`, {
                  method: 'POST',
                  body: fd,
                })
                const json = (await res.json()) as {
                  url?: string
                  groesse_bytes?: number
                  error?: string
                }
                if (!res.ok || !json.url) throw new Error(json.error ?? 'Upload fehlgeschlagen')
                const ins = await insertLeadDokument({
                  leadId: dokument.leadId,
                  name: file.name,
                  datei_url: json.url,
                  groesse_bytes: json.groesse_bytes ?? file.size,
                  art: art ?? 'sonstiges',
                  fuerKunde,
                })
                if (!ins.ok) throw new Error(ins.message)
              }
            } else if (dokument.kind === 'kunde') {
              for (const file of list) {
                const fd = new FormData()
                fd.set('file', file)
                fd.set('filename', file.name)
                const res = await fetch(`/api/kunden/${dokument.kundeId}/dokument/upload`, {
                  method: 'POST',
                  body: fd,
                })
                const json = (await res.json()) as {
                  url?: string
                  groesse_bytes?: number
                  error?: string
                }
                if (!res.ok || !json.url) throw new Error(json.error ?? 'Upload fehlgeschlagen')
                const ins = await insertKundeDokument({
                  kundeId: dokument.kundeId,
                  name: file.name,
                  datei_url: json.url,
                  groesse_bytes: json.groesse_bytes ?? file.size,
                  fuerKunde,
                })
                if (!ins.ok) throw new Error(ins.message)
              }
            } else if (dokument.kind === 'handwerker') {
              const supabase = createClient()
              for (const file of list) {
                const path = `${dokument.handwerkerId}/${INDIVIDUELL_TYP_SLUG}-${Date.now()}-${safeFileName(file.name)}`
                const { error: upErr } = await supabase.storage
                  .from(PARTNER_DOCS_BUCKET)
                  .upload(path, file, {
                    upsert: false,
                    contentType: file.type || undefined,
                  })
                if (upErr) logDbError('components/vorgang/DetailQuickActions:query', upErr)
                if (upErr) throw new Error(upErr.message)
                const ins = await insertPartnerDokument({
                  handwerker_id: dokument.handwerkerId,
                  auftrag_id: null,
                  typ: INDIVIDUELL_TYP_SLUG,
                  bezeichnung: file.name,
                  gueltig_bis: null,
                  datei_url: path,
                  notizen: null,
                })
                if (!ins.ok) {
                  await supabase.storage.from(PARTNER_DOCS_BUCKET).remove([path])
                  throw new Error(ins.message)
                }
              }
            } else {
              const urls: string[] = []
              for (const file of list) {
                const fd = new FormData()
                fd.set('file', file)
                fd.set('filename', file.name)
                const res = await fetch(
                  `/api/auftraege/${dokument.auftragId}/timeline-foto/upload`,
                  { method: 'POST', body: fd }
                )
                const json = (await res.json()) as { url?: string; error?: string }
                if (!res.ok || !json.url) throw new Error(json.error ?? 'Upload fehlgeschlagen')
                urls.push(json.url)
              }
              const name = list.length === 1 ? list[0]!.name : `${list.length} Dateien`
              const r = await createAuftragDokumentEintrag({
                auftragId: dokument.auftragId,
                titel: name,
                beschreibung: null,
                foto_urls: urls,
                fuerKunde,
              })
              if (!r.ok) throw new Error(r.message)
            }
            toast.success(
              list.length === 1 ? 'Dokument hochgeladen' : `${list.length} Dokumente hochgeladen`
            )
            onSaved?.()
          }
        )
      } catch (e) {
        toast.systemError(e, 'ui', 'Upload fehlgeschlagen')
      } finally {
        setUploading(false)
        if (fileRef.current) fileRef.current.value = ''
      }
    },
    [dokument, onSaved, uploading]
  )

  const quickBar: QuickBarAction[] = [
    {
      id: 'call',
      label: 'Anrufen',
      icon: 'phone',
      disabled: !telefon?.trim(),
      onClick: openPhone,
    },
    {
      id: 'mail',
      label: 'Mail',
      icon: 'mail',
      disabled: !email?.trim(),
      onClick: openMail,
    },
    ...(whatsapp && wa?.sichtbar
      ? [
          {
            id: 'whatsapp',
            label: 'WhatsApp',
            icon: 'brand-whatsapp',
            onClick: () => router.push(nachrichtenHref(whatsapp)),
          },
        ]
      : []),
    {
      id: 'notiz',
      label: 'Notiz',
      icon: 'messages',
      disabled: !notiz || pending,
      onClick: () => setNotizOpen(true),
    },
    {
      id: 'dokument',
      label: uploading ? 'Lädt…' : 'Dokument',
      icon: 'files',
      disabled: !dokument || uploading,
      onClick: () => fileRef.current?.click(),
    },
  ]

  const sheets = (
    <>
      <input
        ref={fileRef}
        type="file"
        multiple
        accept={DOC_ACCEPT}
        className="hidden"
        disabled={!dokument || uploading}
        onChange={(e) => {
          const picked = e.target.files?.length ? Array.from(e.target.files) : []
          if (!picked.length) return
          // Vorgang/Kunde/Auftrag: erst wählen (Art, intern oder Kunde), dann hochladen
          if (dokument && dokument.kind !== 'handwerker') {
            setUploadArt('sonstiges')
            setUploadFuer(null)
            setArtFiles(picked)
            if (fileRef.current) fileRef.current.value = ''
            return
          }
          void uploadFiles(picked)
        }}
      />

      <EditorSheet
        open={Boolean(artFiles)}
        onClose={() => setArtFiles(null)}
        title="Dokument hochladen"
        size="md"
        secondary={{ label: 'Abbrechen', kind: 'ghost', disabled: uploading }}
        primary={{
          label: 'Hochladen',
          icon: 'upload',
          busy: uploading,
          disabled: !uploadFuer,
          onClick: () => {
            const list = artFiles
            setArtFiles(null)
            if (list?.length) void uploadFiles(list, uploadArt, uploadFuer)
          },
        }}
      >
        <p className="dok-upload-dateien">
          {artFiles?.length === 1 ? artFiles[0]!.name : `${artFiles?.length ?? 0} Dateien`}
        </p>
        {dokument?.kind === 'lead' ? (
          <div className="field">
            <div className="field-label">Art</div>
            <MockSegment
              value={uploadArt}
              onChange={(v) => setUploadArt(v as DokumentArt)}
              options={DOKUMENT_ARTEN.map((a) => ({ value: a, label: DOKUMENT_ART_LABEL[a] }))}
              aria-label="Art des Dokuments"
            />
          </div>
        ) : null}
        <div className="field">
          <div className="field-label">Für</div>
          <MockSegment
            value={uploadFuer ?? ''}
            onChange={(v) => setUploadFuer(v as DokFuer)}
            options={[
              { value: 'intern', label: 'Intern' },
              { value: 'kunde', label: 'Kunde' },
            ]}
            aria-label="Sichtbar für"
          />
        </div>
      </EditorSheet>

      <EditorSheet
        open={notizOpen}
        onClose={() => {
          if (pending) return
          setNotizOpen(false)
        }}
        title="Notiz schreiben"
        size="md"
        dirty={notizText.trim().length > 0}
        secondary={{
          label: 'Abbrechen',
          onClick: () => setNotizOpen(false),
          disabled: pending,
          kind: 'ghost',
        }}
        primary={{
          label: pending ? 'Speichern…' : 'Speichern',
          onClick: saveNotiz,
          disabled: pending || !notizText.trim(),
          busy: pending,
        }}
      >
      {fieldErrors._form ? <p className="field-error" role="alert">{fieldErrors._form}</p> : null}
                <label className="field">
          <span>Notiz</span>
          <MockTextarea rows={6} value={notizText} onChange={(e) => setNotizText(e.target.value)} placeholder="Kurz notieren…" autoFocus disabled={pending} />
        </label>
      </EditorSheet>
    </>
  )

  return { quickBar, sheets }
}
