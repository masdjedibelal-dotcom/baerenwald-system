'use client'

import { funktionAn } from '@/lib/marke'
import { MockBtn } from '@/components/mock-ui'
import { MockCard } from '@/components/mock-ui/MockCard'
import { MockField,MockInput } from '@/components/mock-ui/MockForm'
import { MockIcon } from '@/components/mock-ui/MockIcon'
import { EditorSheet } from '@/components/surfaces/EditorSheet'
import { useEffect,useState } from 'react'
import { saveKundeMeldeLegalUrls } from '@/app/actions/kunden-organisation'
import {
  normalizeOrgHttpUrl,
  orgMeldeLegalUrlsReady,
  ORG_MELDE_LEGAL_REQUIRED_HINT,
} from '@/lib/org/melde-legal-urls'
import { buildMeldeLink } from '@/lib/org/org-portal-helpers'
import { toast } from '@/components/ui/app-toast'
import { C } from '@/lib/tokens/colors'
import { TOAST } from '@/lib/copy'

/**
 * Legal-URLs (Impressum/Datenschutz) als Zeilen; Stift → Blatt mit Abbrechen/Speichern (Bearbeiten-Regel 06.12.) + Melde-Link / QR / Aushang.
 * Kein Sprung zum alten Organisation-Tab.
 */
export function MeldeLinksCard({
  kundeId,
  orgSlug,
  meldeSlug,
  aushangPdfHref,
  impressumUrl,
  datenschutzUrl,
  onSaved,
}: {
  kundeId: string
  orgSlug: string
  meldeSlug?: string | null
  /** @deprecated Label entfällt — nur noch Download-Button */
  qrLabel?: string
  aushangPdfHref?: string | null
  impressumUrl?: string | null
  datenschutzUrl?: string | null
  onSaved?: (next: {
    impressum_url: string | null
    datenschutz_url: string | null
  }) => void
}) {
  const [impressum, setImpressum] = useState(impressumUrl?.trim() ?? '')
  const [datenschutz, setDatenschutz] = useState(datenschutzUrl?.trim() ?? '')
  const [savedImpressum, setSavedImpressum] = useState(impressumUrl ?? null)
  const [savedDatenschutz, setSavedDatenschutz] = useState(datenschutzUrl ?? null)
  const [saving, setSaving] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [editOpen, setEditOpen] = useState(false)

  useEffect(() => {
    setImpressum(impressumUrl?.trim() ?? '')
    setDatenschutz(datenschutzUrl?.trim() ?? '')
    setSavedImpressum(impressumUrl ?? null)
    setSavedDatenschutz(datenschutzUrl ?? null)
    setErr(null)
  }, [impressumUrl, datenschutzUrl, kundeId])

  const legalReady = orgMeldeLegalUrlsReady({
    impressum_url: savedImpressum,
    datenschutz_url: savedDatenschutz,
  })
  const dirty =
    (normalizeOrgHttpUrl(impressum) ?? '') !==
      (normalizeOrgHttpUrl(savedImpressum) ?? '') ||
    (normalizeOrgHttpUrl(datenschutz) ?? '') !==
      (normalizeOrgHttpUrl(savedDatenschutz) ?? '')

  const meldeLink = buildMeldeLink(orgSlug, meldeSlug)
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null)
  const qrFileSlug = meldeSlug?.trim()
    ? `melde-qr-${orgSlug}-${meldeSlug.trim().toLowerCase()}.png`
    : `melde-qr-${orgSlug}.png`

  useEffect(() => {
    if (!legalReady || !funktionAn('hvWorkflow')) {
      setQrDataUrl(null)
      return
    }
    let cancelled = false
    void import('qrcode').then((QRCode) =>
      QRCode.toDataURL(meldeLink, {
        width: 360,
        margin: 2,
        color: { dark: C.greenDark, light: C.white },
      }).then((url) => {
        if (!cancelled) setQrDataUrl(url)
      })
    )
    return () => {
      cancelled = true
    }
  }, [meldeLink, legalReady])

  async function speichern() {
    setErr(null)
    setSaving(true)
    try {
      const res = await saveKundeMeldeLegalUrls(kundeId, {
        impressum_url: impressum,
        datenschutz_url: datenschutz,
      })
      if (!res.ok) {
        setErr(res.message)
        toast.systemError(res)
        return
      }
      setSavedImpressum(res.impressum_url)
      setSavedDatenschutz(res.datenschutz_url)
      setImpressum(res.impressum_url ?? '')
      setDatenschutz(res.datenschutz_url ?? '')
      onSaved?.({
        impressum_url: res.impressum_url,
        datenschutz_url: res.datenschutz_url,
      })
      toast.success(TOAST.links_gespeichert)
      setEditOpen(false)
    } finally {
      setSaving(false)
    }
  }

  function oeffnen() {
    setImpressum(savedImpressum?.trim() ?? '')
    setDatenschutz(savedDatenschutz?.trim() ?? '')
    setErr(null)
    setEditOpen(true)
  }

  function kopieren() {
    if (!legalReady) {
      toast.error(ORG_MELDE_LEGAL_REQUIRED_HINT)
      return
    }
    void navigator.clipboard.writeText(meldeLink).then(
      () => toast.success(TOAST.melde_link_kopiert),
      () => toast.error(TOAST.kopieren_fehlgeschlagen)
    )
  }

  function downloadQr() {
    if (!legalReady) {
      toast.error(ORG_MELDE_LEGAL_REQUIRED_HINT)
      return
    }
    if (!qrDataUrl) {
      toast.error(TOAST.qr_code_noch_nicht_bereit)
      return
    }
    const a = document.createElement('a')
    a.href = qrDataUrl
    a.download = qrFileSlug
    a.rel = 'noopener'
    document.body.appendChild(a)
    a.click()
    a.remove()
  }

  return (
    <MockCard
      title="Links"
      icon="link"
      className="objekte-links"
      actions={
        <MockBtn sm kind="secondary" icon="pencil" title="Bearbeiten" aria-label="Links bearbeiten" onClick={oeffnen} />
      }
    >
      <div className="props" style={{ marginBottom: 12 }}>
        <div className="prop">
          <span className="prop-l">Impressum (Mieter)</span>
          <span className="prop-v">{savedImpressum?.trim() || '—'}</span>
        </div>
        <div className="prop">
          <span className="prop-l">Datenschutz (Mieter)</span>
          <span className="prop-v">{savedDatenschutz?.trim() || '—'}</span>
        </div>
      </div>
      {!legalReady ? (
        <p className="text-fs-text leading-relaxed" style={{ color: 'var(--text-3)', margin: '0 0 12px' }}>
          {funktionAn('hvWorkflow')
            ? 'Beide Links eintragen, danach sind Melde-Link, QR und Aushang verfügbar.'
            : 'Beide Links eintragen, danach ist der Melde-Link verfügbar.'}
        </p>
      ) : null}

      <EditorSheet
        open={editOpen}
        onClose={() => setEditOpen(false)}
        title="Links bearbeiten"
        context="detail"
        dirty={dirty}
        onConfirm={() => void speichern()}
        confirmDisabled={saving || !dirty}
        confirmBusy={saving}
      >
        <div className="space-y-3">
          <MockField label="Impressum-URL (Mieter)" required full>
            <MockInput type="url" inputMode="url" autoComplete="url" placeholder="www.ihre-verwaltung.de/impressum" value={impressum} onChange={(e) => {
                setImpressum(e.target.value)
                setErr(null)
              }} />
          </MockField>
          <MockField label="Datenschutz-URL (Mieter)" required full>
            <MockInput type="url" inputMode="url" autoComplete="url" placeholder="www.ihre-verwaltung.de/datenschutz" value={datenschutz} onChange={(e) => {
                setDatenschutz(e.target.value)
                setErr(null)
              }} />
          </MockField>
          {err ? (
            <p className="text-fs-meta font-semibold text-danger" role="alert">
              {err}
            </p>
          ) : null}
        </div>
      </EditorSheet>

      {legalReady ? (
        <div className="objekte-links__row">
          <div className="objekte-links__linkbox">
            <span className="objekte-links__url" title={meldeLink}>
              {meldeLink}
            </span>
            <MockBtn sm kind="ghost" icon="copy" title="Link kopieren" onClick={kopieren} />
          </div>
        </div>
      ) : null}

      {/* QR-Code und Aushang nur mit HV-Ablauf (TEO) — Bärenwald: nur der Link */}
      {funktionAn('hvWorkflow') ? (
      <div className="objekte-links__actions">
        <MockBtn
          sm
          kind="secondary"
          icon="download"
          disabled={!legalReady || !qrDataUrl}
          title={!legalReady ? ORG_MELDE_LEGAL_REQUIRED_HINT : undefined}
          onClick={downloadQr}
        >
          QR-Code
        </MockBtn>
        {aushangPdfHref ? (
          legalReady ? (
            <a
              className="btn secondary sm"
              href={aushangPdfHref}
              target="_blank"
              rel="noopener noreferrer"
            >
              <MockIcon ctx="btn" n="file-text" size={14} />
              Aushang PDF
            </a>
          ) : (
            <span
              className="btn secondary sm"
              style={{ opacity: 0.45, cursor: 'not-allowed', pointerEvents: 'none' }}
              title={ORG_MELDE_LEGAL_REQUIRED_HINT}
            >
              <MockIcon ctx="btn" n="file-text" size={14} />
              Aushang PDF
            </span>
          )
        ) : null}
      </div>
      ) : null}
    </MockCard>
  )
}
