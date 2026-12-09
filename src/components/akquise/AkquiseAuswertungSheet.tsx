'use client'

import { EditorSheet } from '@/components/surfaces/EditorSheet'
import { formatDatum } from '@/lib/format/geld-datum'
import { INTERESSE_HEISS, interesse, mailProblem, type AkquiseZeile } from '@/lib/akquise/model'

type Werte = {
  name: string
  verschickt: number
  zugestellt: number
  probleme: number
  gelesen: number
  heiss: number
  website: number
  reaktion: number
  kunde: number
  absage: number
  von: string
  bis: string
}

const OHNE = 'Ohne Vorlage / außerhalb des CRM'

function auswerten(zeilen: AkquiseZeile[]): Werte[] {
  const m = new Map<string, Werte>()
  for (const z of zeilen) {
    if (!z.mail_am) continue
    const name = z.mail_vorlage_name || OHNE
    const w =
      m.get(name) ??
      ({ name, verschickt: 0, zugestellt: 0, probleme: 0, gelesen: 0, heiss: 0, website: 0, reaktion: 0, kunde: 0, absage: 0, von: z.mail_am, bis: z.mail_am } as Werte)
    const i = interesse(z)
    w.verschickt++
    if (mailProblem(z)) w.probleme++
    else if (z.mail_status && z.mail_status !== 'gesendet') w.zugestellt++
    if (z.mail_echte_oeffnungen > 0) w.gelesen++
    if (i && INTERESSE_HEISS.includes(i)) w.heiss++
    if (z.mail_echte_klicks > 0 || z.web_besuche > 0) w.website++
    if (z.stand === 'im_gespraech' || z.stand === 'termin' || z.stand === 'kunde') w.reaktion++
    if (z.stand === 'kunde') w.kunde++
    if (z.stand === 'kein_interesse') w.absage++
    if (z.mail_am < w.von) w.von = z.mail_am
    if (z.mail_am > w.bis) w.bis = z.mail_am
    m.set(name, w)
  }
  return [...m.values()].sort((a, b) => (a.name === OHNE ? 1 : b.name === OHNE ? -1 : b.verschickt - a.verschickt))
}

function Quote({ n, von }: { n: number; von: number }) {
  return (
    <span className="akq-aw-wert">
      {n}
      <small>{von ? `${Math.round((n / von) * 100)} %` : ''}</small>
    </span>
  )
}

/** Akquise: wie gut jede Mail-Vorlage ankommt (gelesen, heiß, Website, Gespräch/Termin/Kunde). */
export function AkquiseAuswertungSheet({ open, zeilen, onClose }: { open: boolean; zeilen: AkquiseZeile[]; onClose: () => void }) {
  if (!open) return null
  const liste = auswerten(zeilen)
  return (
    <EditorSheet open onClose={onClose} title="Auswertung je Vorlage" subtitle="Alle verschickten Akquise-Mails" size="lg" dirty={false}>
      <div className="akq-aw">
        <p className="akq-hinweis">
          „Gelesen“ und „Heiß“ zählen nur echte Öffnungen. Scanner und Apple-Vorabladen sind herausgerechnet. Quoten beziehen sich auf verschickte Mails.
          „Reaktion“ heißt: Stand steht auf Im Gespräch, Termin oder Kunde.
        </p>
        {liste.length === 0 ? <p className="akq-hinweis">Noch keine Mails verschickt.</p> : null}
        {liste.map((w) => (
          <section key={w.name} className="akq-aw-karte">
            <div className="akq-aw-kopf">
              <strong>{w.name}</strong>
              <span>
                {w.verschickt} verschickt · {w.von === w.bis ? formatDatum(w.von) : `${formatDatum(w.von)} – ${formatDatum(w.bis)}`}
              </span>
            </div>
            <div className="akq-aw-raster">
              <div>
                <span className="akq-aw-label">Gelesen</span>
                <Quote n={w.gelesen} von={w.verschickt} />
              </div>
              <div>
                <span className="akq-aw-label">Heiß</span>
                <Quote n={w.heiss} von={w.verschickt} />
              </div>
              <div>
                <span className="akq-aw-label">Link / Website</span>
                <Quote n={w.website} von={w.verschickt} />
              </div>
              <div>
                <span className="akq-aw-label">Reaktion</span>
                <Quote n={w.reaktion} von={w.verschickt} />
              </div>
              <div>
                <span className="akq-aw-label">Kunde</span>
                <Quote n={w.kunde} von={w.verschickt} />
              </div>
              <div>
                <span className="akq-aw-label">Kein Interesse</span>
                <Quote n={w.absage} von={w.verschickt} />
              </div>
            </div>
            {w.probleme ? <p className="akq-hinweis">{w.probleme} unzustellbar oder als Spam markiert</p> : null}
          </section>
        ))}
      </div>
    </EditorSheet>
  )
}
