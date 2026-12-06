'use client'

import { useCallback, useEffect, useState } from 'react'
import { MockBtn } from '@/components/mock-ui'
import { MockIcon } from '@/components/mock-ui/MockIcon'
import { MockField, MockInput } from '@/components/mock-ui/MockForm'
import { EditorSheet } from '@/components/surfaces/EditorSheet'
import { toast } from '@/components/ui/app-toast'
import { PROFIL_NAME } from '@/lib/marke'
import { formatDatum, formatNumber } from '@/lib/format/geld-datum'
import type { SocialProfilZeile } from '@/lib/dashboard/social'
import { ladeSocialProfile, speichereSocialKennzahlen } from '@/app/(dashboard)/social-actions'

function zahl(n: number | null | undefined): string {
  return n == null ? '—' : formatNumber(n)
}

/** Veränderung zum vorigen Stand, z. B. „+12 seit 01.12.“ */
function veraenderung(z: SocialProfilZeile, feld: 'follower' | 'beitraege' | 'reichweite'): string | null {
  const a = z.aktuell?.[feld]
  const v = z.vorher?.[feld]
  if (a == null || v == null || !z.vorher) return null
  const d = a - v
  return `${d > 0 ? '+' : d < 0 ? '−' : '±'}${formatNumber(Math.abs(d))} seit ${formatDatum(z.vorher.stand)}`
}

const FELDER: Array<{ key: 'follower' | 'beitraege' | 'reichweite'; label: string }> = [
  { key: 'follower', label: 'Follower' },
  { key: 'beitraege', label: 'Beiträge' },
  { key: 'reichweite', label: 'Reichweite' },
]

/** Dashboard „Marketing“ → Reiter „Social Media“: je Profil Logo, Link und die wichtigsten Kennzahlen. */
export function SocialProfileTab() {
  const [zeilen, setZeilen] = useState<SocialProfilZeile[] | null>(null)
  const [fehler, setFehler] = useState<string | null>(null)
  const [offen, setOffen] = useState<SocialProfilZeile | null>(null)
  const [entwurf, setEntwurf] = useState({ follower: '', beitraege: '', reichweite: '' })
  const [pending, setPending] = useState(false)

  const laden = useCallback(async () => {
    const r = await ladeSocialProfile()
    if (r.ok) {
      setZeilen(r.zeilen)
      setFehler(null)
    } else setFehler(r.message)
  }, [])

  useEffect(() => {
    void laden()
  }, [laden])

  function bearbeiten(z: SocialProfilZeile) {
    setEntwurf({
      follower: z.aktuell?.follower != null ? String(z.aktuell.follower) : '',
      beitraege: z.aktuell?.beitraege != null ? String(z.aktuell.beitraege) : '',
      reichweite: z.aktuell?.reichweite != null ? String(z.aktuell.reichweite) : '',
    })
    setOffen(z)
  }

  async function speichern() {
    if (!offen) return
    setPending(true)
    const r = await speichereSocialKennzahlen(offen.plattform, entwurf)
    setPending(false)
    if (!r.ok) {
      toast.error(r.message)
      return
    }
    toast.success('Kennzahlen gespeichert')
    setOffen(null)
    void laden()
  }

  if (fehler) return <div className="social-leer">{fehler}</div>
  if (!zeilen) return <div className="social-leer">Wird geladen …</div>
  if (!zeilen.length) return <div className="social-leer">Noch keine Profile hinterlegt.</div>

  return (
    <>
      <ul className="social-liste">
        {zeilen.map((z) => (
          <li key={z.plattform} className="social-zeile">
            <div className="social-kopf">
              <span className="social-logo" aria-hidden>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={`/brand/social/${z.plattform}.svg`} width={20} height={20} alt="" />
              </span>
              <div className="social-name">
                <strong>{PROFIL_NAME[z.plattform]}</strong>
                <span>
                  {z.handle}
                  {z.aktuell ? ` · Stand ${formatDatum(z.aktuell.stand)}` : ' · noch keine Zahlen'}
                  {z.quelle === 'automatisch' ? ' · automatisch' : ''}
                </span>
              </div>
              <div className="social-aktionen">
                <a className="social-link" href={z.url} target="_blank" rel="noopener noreferrer">
                  Profil öffnen
                  <MockIcon n="external-link" ctx="row" size={13} aria-hidden />
                </a>
                {z.quelle === 'manuell' ? (
                  <MockBtn
                    type="button"
                    kind="ghost"
                    size="sm"
                    aria-label={`Kennzahlen ${PROFIL_NAME[z.plattform]} bearbeiten`}
                    onClick={() => bearbeiten(z)}
                  >
                    <MockIcon n="pencil" ctx="row" size={15} aria-hidden />
                  </MockBtn>
                ) : null}
              </div>
            </div>
            <div className="social-werte">
              {FELDER.map((f) => {
                const d = veraenderung(z, f.key)
                return (
                  <div key={f.key} className="mkt-kpi">
                    <div className="mkt-kpi-label">{f.label}</div>
                    <div className="mkt-kpi-row">
                      <span className={`mkt-kpi-val${z.aktuell?.[f.key] == null ? ' muted' : ''}`}>{zahl(z.aktuell?.[f.key])}</span>
                      {d ? <span className={`mkt-kpi-detail${d.startsWith('+') ? ' positive' : ''}`}>{d}</span> : null}
                    </div>
                  </div>
                )
              })}
            </div>
          </li>
        ))}
      </ul>

      <EditorSheet
        open={offen != null}
        onClose={() => (pending ? undefined : setOffen(null))}
        title={offen ? `${PROFIL_NAME[offen.plattform]}: Kennzahlen` : 'Kennzahlen'}
        size="md"
        secondary={{ label: 'Abbrechen', onClick: () => setOffen(null), disabled: pending, kind: 'ghost' }}
        primary={{ label: pending ? 'Speichern…' : 'Speichern', onClick: () => void speichern(), disabled: pending, busy: pending }}
      >
        <p className="social-hinweis">
          Reichweite = erreichte Konten der letzten 28 Tage. Die Zahlen stehen in der Statistik des Profils (Instagram: Professionelles Dashboard, LinkedIn: Analysen, Facebook: Meta Business
          Suite). Gespeichert wird mit dem heutigen Datum; der bisherige Stand bleibt zum Vergleich.
        </p>
        {FELDER.map((f) => (
          <MockField key={f.key} label={f.label}>
            <MockInput
              inputMode="numeric"
              value={entwurf[f.key]}
              onChange={(e) => setEntwurf((s) => ({ ...s, [f.key]: e.target.value }))}
              placeholder="z. B. 120"
              disabled={pending}
            />
          </MockField>
        ))}
      </EditorSheet>
    </>
  )
}
