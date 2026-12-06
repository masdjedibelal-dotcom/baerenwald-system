'use client'

import { istTeo } from '@/lib/marke'

import { MockBtn } from '@/components/mock-ui'
import { MockCard } from '@/components/mock-ui/MockCard'
import { useEffect, useState, type ReactNode } from 'react'
import { StammdatenPortalZeile } from '@/components/crm/StammdatenPortalZeile'
import { PartnerEditSheet } from '@/components/handwerker/PartnerEditSheet'
import type { Handwerker } from '@/lib/types'

function telHref(tel: string) {
  return `tel:${tel.replace(/\s/g, '')}`
}

function PropRow({ label, value }: { label: string; value: ReactNode }) {
  if (value == null || value === '' || value === '—') {
    return (
      <div className="prop">
        <div className="prop-l">{label}</div>
        <div className="prop-v">—</div>
      </div>
    )
  }
  return (
    <div className="prop">
      <div className="prop-l">{label}</div>
      <div className="prop-v">{value}</div>
    </div>
  )
}

export type EntityPartnerStammDraft = {
  displayName: string
  firma?: string
  geschaeftsfuehrer?: string
  gewerkLabel?: string
  telefon: string
  email: string
  adresse: string
}

type GewerkOpt = { id: string; name: string; slug: string }

type Props = {
  handwerkerId: string
  initial: EntityPartnerStammDraft
  /** Volle Zeile für EditorSheet */
  editHandwerker?: Handwerker | null
  gewerkeOptionen?: GewerkOpt[]
  portalGesperrt?: boolean
  onInvite?: () => void
  disabled?: boolean
  /**
   * @deprecated Internes EditorSheet — wenn gesetzt, überschreibt Sheet.
   */
  onEdit?: () => void
  onSaved?: () => void
  /** Optional von außen gesteuert (z. B. „…“-Menü im Seitenkopf öffnet dasselbe Blatt wie der Stift) */
  sheetOffen?: boolean
  onSheetOffenChange?: (offen: boolean) => void
}

/** Stammdaten-View + Bearbeiten über EditorSheet (mobil Bottom, Desktop Slide-over). */
export function EntityHandwerkerStammdatenCard({
  handwerkerId,
  initial,
  editHandwerker = null,
  gewerkeOptionen = [],
  portalGesperrt = false,
  onInvite,
  disabled = false,
  onEdit,
  onSaved,
  sheetOffen,
  onSheetOffenChange,
}: Props) {
  const [draft, setDraft] = useState(initial)
  const [sheetOpenIntern, setSheetOpenIntern] = useState(false)
  const sheetOpen = sheetOffen ?? sheetOpenIntern
  const setSheetOpen = (offen: boolean) => {
    if (onSheetOffenChange) onSheetOffenChange(offen)
    else setSheetOpenIntern(offen)
  }

  useEffect(() => {
    setDraft(initial)
  }, [initial])

  const tel = draft.telefon.trim()
  const mail = draft.email.trim()
  const firma = draft.firma?.trim() || ''
  const gf = draft.geschaeftsfuehrer?.trim() || ''
  const gewerk = draft.gewerkLabel?.trim() || ''
  const canSheet = Boolean(editHandwerker) && !disabled
  const showPencil = (canSheet || Boolean(onEdit)) && !disabled

  function beginEdit() {
    if (onEdit) {
      onEdit()
      return
    }
    setSheetOpen(true)
  }

  return (
    <>
      <MockCard
        title="Stammdaten"
        actions={
          showPencil ? (
            <MockBtn sm kind="secondary" icon="pencil" title="Bearbeiten" onClick={beginEdit} />
          ) : null
        }
      >
        {/* TEO: Name steht schon im Kopf der Seite – nicht noch einmal groß (wie beim Kunden) */}
        {istTeo ? null : (
          <div className="vgid">
            <div className="vgid-name">{draft.displayName.trim() || '—'}</div>
            {gewerk ? <div className="vgid-meta">{gewerk}</div> : null}
          </div>
        )}

        <div className="detail-soft-block">
          <div className="props">
            {firma && firma !== draft.displayName.trim() ? (
              <PropRow label="Betrieb" value={firma} />
            ) : null}
            <PropRow label="Geschäftsführer" value={gf || '—'} />
            <PropRow label="Gewerk" value={gewerk || '—'} />
            <PropRow label="Adresse" value={draft.adresse.trim() || '—'} />
            <PropRow
              label="Telefon"
              value={
                tel ? (
                  <a className="link" href={telHref(tel)}>
                    {tel}
                  </a>
                ) : (
                  '—'
                )
              }
            />
            <PropRow
              label="E-Mail"
              value={
                mail ? (
                  <a className="link" href={`mailto:${mail}`}>
                    {mail}
                  </a>
                ) : (
                  '—'
                )
              }
            />
            <StammdatenPortalZeile
              handwerkerId={handwerkerId}
              fallbackEmail={draft.email}
              gesperrt={portalGesperrt}
              onInvite={onInvite}
            />
          </div>
        </div>
      </MockCard>

      {!onEdit && editHandwerker ? (
        <PartnerEditSheet
          open={sheetOpen}
          onClose={() => setSheetOpen(false)}
          handwerker={editHandwerker}
          gewerkeOptionen={gewerkeOptionen}
          focus="stamm"
          onSaved={onSaved}
        />
      ) : null}
    </>
  )
}
