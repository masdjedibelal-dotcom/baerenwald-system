'use client'

import { MockBtn, MockChip } from '@/components/mock-ui'
import { MockField, MockInput, MockSelect, MockTextarea } from '@/components/mock-ui/MockForm'
import { MockProp } from '@/components/mock-ui/MockProp'
import { EditorSheet } from '@/components/surfaces/EditorSheet'
import { toast } from '@/components/ui/app-toast'
import Link from 'next/link'
import { useEffect, useState } from 'react'
import { formatDatum, formatDatumZeit } from '@/lib/format/geld-datum'
import {
  akquiseAlsKunde,
  ladeAkquiseVerlauf,
  setzeStand,
  speichereAkquiseStamm,
  speichereNotiz,
  type AkquiseStammInput,
} from '@/app/(dashboard)/akquise/actions'
import {
  BRANCHE_LABEL,
  GEBIET_LABEL,
  GROESSE_LABEL,
  STAND_LABEL,
  STAND_REIHE,
  TYP_LABEL,
  WELLE_LABEL,
  brancheKey,
  gebietAusPlz,
  INTERESSE_LABEL,
  interesse,
  interesseDetails,
  type AkquiseAktivitaet,
  type AkquiseZeile,
} from '@/lib/akquise/model'

const ART_LABEL: Record<AkquiseAktivitaet['art'], string> = {
  brief: 'Brief',
  mail: 'Mail',
  anruf: 'Anruf',
  notiz: 'Notiz',
  stand: 'Stand',
  zugestellt: 'Mail zugestellt',
  gelesen: 'Mail geöffnet',
  auto: 'Automatisch',
  klick: 'Link geklickt',
  website: 'Website besucht',
}

function ohneProtokoll(url: string): string {
  return url.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '')
}

function Ext({ href, children }: { href: string; children: string }) {
  return (
    <a href={href.startsWith('http') ? href : `https://${href}`} target="_blank" rel="noreferrer">
      {children}
    </a>
  )
}

export function AkquiseDetailSheet({
  zeile,
  onClose,
  onChange,
  onMail,
  onAnruf,
  onBriefUmschalten,
  position,
  onVorher,
  onNaechste,
}: {
  zeile: AkquiseZeile | null
  onClose: () => void
  onChange: (z: AkquiseZeile) => void
  onMail: (id: string) => void
  onAnruf: (id: string) => void
  onBriefUmschalten: (z: AkquiseZeile) => void
  position: string | null
  onVorher?: () => void
  onNaechste?: () => void
}) {
  const [verlauf, setVerlauf] = useState<AkquiseAktivitaet[] | null>(null)
  const [notiz, setNotiz] = useState('')
  const [bearbeiten, setBearbeiten] = useState(false)
  const [kundeBusy, setKundeBusy] = useState(false)

  const id = zeile?.id ?? null
  useEffect(() => {
    if (!id) return
    setVerlauf(null)
    let aktiv = true
    void ladeAkquiseVerlauf(id).then((r) => {
      if (aktiv) setVerlauf(r.ok ? r.verlauf : [])
    })
    return () => {
      aktiv = false
    }
    // Verlauf neu laden, wenn sich die Zeile ändert (z. B. nach Anruf/Mail)
  }, [id, zeile?.updated_at])

  useEffect(() => {
    setNotiz(zeile?.notiz ?? '')
  }, [id]) // eslint-disable-line react-hooks/exhaustive-deps -- nur beim Wechsel der Zeile übernehmen

  if (!zeile) return null
  const z = zeile

  async function stand(s: (typeof STAND_REIHE)[number]) {
    if (s === z.stand) return
    const r = await setzeStand(z.id, s)
    if (!r.ok) return toast.error(r.message)
    onChange(r.zeile)
  }

  async function notizSpeichern() {
    if ((z.notiz ?? '') === notiz) return
    const r = await speichereNotiz(z.id, notiz)
    if (!r.ok) return toast.error(r.message)
    onChange(r.zeile)
    toast.success('Notiz gespeichert')
  }

  async function alsKunde() {
    setKundeBusy(true)
    const r = await akquiseAlsKunde(z.id)
    setKundeBusy(false)
    if (!r.ok) return toast.error(r.message)
    onChange(r.zeile)
    toast.success('Als Kunde angelegt')
  }

  const gebiet = gebietAusPlz(z.plz)
  const adresse = [z.strasse, [z.plz, z.ort].filter(Boolean).join(' ')].filter(Boolean).join(', ') || z.anschrift

  return (
    <>
      <EditorSheet
        open
        onClose={onClose}
        title={z.firma}
        subtitle={position}
        size="lg"
        dirty={false}
        headerEnd={
          <div className="akq-kopf-nav">
            <MockBtn type="button" kind="ghost" sm icon="chevron-left" title="Vorherige" disabled={!onVorher} onClick={onVorher} />
            <MockBtn type="button" kind="ghost" sm icon="chevron-right" title="Nächste" disabled={!onNaechste} onClick={onNaechste} />
            <MockBtn type="button" kind="ghost" sm icon="pencil" title="Bearbeiten" onClick={() => setBearbeiten(true)} />
          </div>
        }
        secondary={{ label: z.mail_am ? 'Mail erneut' : 'Mail schreiben', icon: 'mail', onClick: () => onMail(z.id) }}
        primary={{ label: 'Anruf erfassen', icon: 'phone', onClick: () => onAnruf(z.id) }}
      >
        <div className="akq-detail">
          <section className="akq-block">
            <div className="form-section-h">Schritte</div>
            <div className="akq-schritte-gross">
              <MockChip active={Boolean(z.brief_am)} icon={z.brief_am ? 'check' : undefined} onClick={() => onBriefUmschalten(z)}>
                {z.brief_am ? `Brief ${formatDatum(z.brief_am)}` : 'Brief abhaken'}
              </MockChip>
              <MockChip active={Boolean(z.mail_am)} icon={z.mail_am ? 'check' : 'mail'} onClick={() => onMail(z.id)}>
                {z.mail_am ? `Mail ${formatDatum(z.mail_am)}` : 'Mail schreiben'}
              </MockChip>
              <MockChip active={z.anrufe > 0} icon="phone" onClick={() => onAnruf(z.id)}>
                {z.anrufe > 0 ? `${z.anrufe}× angerufen` : 'Anruf erfassen'}
              </MockChip>
            </div>
            {z.ergebnis || z.wiedervorlage ? (
              <p className="akq-hinweis">
                {z.ergebnis ? `Letztes Ergebnis: ${z.ergebnis}` : ''}
                {z.ergebnis && z.wiedervorlage ? ' · ' : ''}
                {z.wiedervorlage ? `Wiedervorlage ${formatDatum(z.wiedervorlage)}` : ''}
              </p>
            ) : null}
          </section>

          <section className="akq-block">
            <div className="form-section-h">Stand</div>
            <div className="chiprow">
              {STAND_REIHE.map((s) => (
                <MockChip key={s} active={z.stand === s} onClick={() => void stand(s)}>
                  {STAND_LABEL[s]}
                </MockChip>
              ))}
            </div>
          </section>

          <section className="akq-block">
            <div className="form-section-h">Kontakt</div>
            <MockProp label="Ansprechpartner">{z.ansprechpartner || '—'}</MockProp>
            <MockProp label="Telefon" link={Boolean(z.telefon)}>
              {z.telefon ? <a href={`tel:${z.telefon.replace(/\s/g, '')}`}>{z.telefon}</a> : '—'}
            </MockProp>
            <MockProp label="E-Mail" link={Boolean(z.email)}>
              {z.email ? (
                <>
                  {z.email}
                  {z.email_quelle ? (
                    <span className="akq-quelle">
                      {' · '}
                      {/^https?:/.test(z.email_quelle) ? <Ext href={z.email_quelle}>Fundstelle</Ext> : z.email_quelle}
                    </span>
                  ) : null}
                </>
              ) : (
                <span className="akq-leer">keine gefunden – über den Stift eintragen</span>
              )}
            </MockProp>
            {z.email_alternativen?.length ? <MockProp label="Weitere E-Mails">{z.email_alternativen.join(', ')}</MockProp> : null}
            <MockProp label="Website" link={Boolean(z.website)}>
              {z.website ? <Ext href={z.website}>{ohneProtokoll(z.website)}</Ext> : '—'}
            </MockProp>
            {z.impressum_url ? (
              <MockProp label="Impressum" link>
                <Ext href={z.impressum_url}>öffnen</Ext>
              </MockProp>
            ) : null}
            <MockProp label="Adresse">{adresse || '—'}</MockProp>
            <div className="akq-social">
              {z.instagram ? <Ext href={z.instagram}>Instagram</Ext> : null}
              {z.facebook ? <Ext href={z.facebook}>Facebook</Ext> : null}
              {z.linkedin ? <Ext href={z.linkedin}>LinkedIn</Ext> : null}
              {z.maps_url ? <Ext href={z.maps_url}>Google Maps</Ext> : null}
            </div>
          </section>

          <section className="akq-block">
            <div className="form-section-h">Einordnung</div>
            <MockProp label="Typ">
              {TYP_LABEL[z.typ ?? 'unklar'] ?? z.typ}
              {z.typ_grund ? <span className="akq-quelle"> · {z.typ_grund}</span> : null}
            </MockProp>
            <MockProp label="Branche (Google)">{BRANCHE_LABEL[brancheKey(z.google_kategorie)]}</MockProp>
            <MockProp label="Größe">
              {z.groesse ? `${GROESSE_LABEL[z.groesse] ?? z.groesse}${z.groesse_geschaetzt ? ' (geschätzt aus Google-Bewertungen)' : ''}` : 'unbekannt'}
            </MockProp>
            <MockProp label="Gebiet">{gebiet ? GEBIET_LABEL[gebiet] : '—'}</MockProp>
            <MockProp label="Welle">{WELLE_LABEL[z.welle] ?? z.welle}</MockProp>
            <MockProp label="Google">
              {z.bewertung != null ? `${String(z.bewertung).replace('.', ',')} ★ · ${z.bewertungen_anzahl ?? 0} Bewertungen` : 'keine Bewertung'}
            </MockProp>
            {z.hinweis ? <MockProp label="Hinweis">{z.hinweis}</MockProp> : null}
            <MockProp label="Kunde">
              {z.kunde_id ? (
                <Link href={`/kunden/${z.kunde_id}`}>Zum Kunden</Link>
              ) : (
                <MockBtn type="button" kind="ghost" sm icon="user-plus" disabled={kundeBusy} onClick={() => void alsKunde()}>
                  {kundeBusy ? 'Wird angelegt…' : 'Als Kunde anlegen'}
                </MockBtn>
              )}
            </MockProp>
          </section>

          <section className="akq-block">
            <div className="form-section-h">Notiz</div>
            <MockTextarea rows={3} value={notiz} onChange={(e) => setNotiz(e.target.value)} onBlur={() => void notizSpeichern()} placeholder="Wird beim Verlassen des Felds gespeichert" />
          </section>

          {interesse(z) ? (
            <section className="akq-block">
              <div className="form-section-h">Interesse</div>
              <div className="akq-interesse-kopf">
                <span className={`akq-interesse akq-interesse--${interesse(z)}`}>{INTERESSE_LABEL[interesse(z)!]}</span>
              </div>
              <p className="akq-hinweis">{interesseDetails(z) || 'Noch keine echte Öffnung.'}</p>
            </section>
          ) : null}

          <section className="akq-block">
            <div className="form-section-h">Verlauf</div>
            {verlauf == null ? (
              <p className="akq-hinweis">Wird geladen…</p>
            ) : verlauf.length === 0 ? (
              <p className="akq-hinweis">Noch nichts passiert.</p>
            ) : (
              <ul className="akq-verlauf">
                {verlauf.map((a) => (
                  <li key={a.id} className={`akq-verlauf--${a.art}`}>
                    <div className="akq-verlauf-kopf">
                      <strong>{ART_LABEL[a.art] ?? a.art}</strong>
                      {a.ergebnis ? <span> · {a.ergebnis}</span> : null}
                      <span className="akq-quelle">
                        {' '}
                        · {formatDatumZeit(a.created_at)}
                        {a.erstellt_von_name ? ` · ${a.erstellt_von_name}` : ''}
                      </span>
                    </div>
                    {a.notiz ? <div className="akq-verlauf-text">{a.notiz}</div> : null}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </EditorSheet>

      <AkquiseStammSheet open={bearbeiten} zeile={z} onClose={() => setBearbeiten(false)} onSaved={onChange} />
    </>
  )
}

/* ---------- Stammdaten bearbeiten ---------- */

const TEXT_FELDER: Array<[keyof AkquiseStammInput, string, string?]> = [
  ['firma', 'Firma'],
  ['ansprechpartner', 'Ansprechpartner'],
  ['email', 'E-Mail', 'email'],
  ['telefon', 'Telefon', 'tel'],
  ['website', 'Website'],
  ['strasse', 'Straße und Hausnummer'],
  ['plz', 'PLZ'],
  ['ort', 'Ort'],
  ['instagram', 'Instagram (Link)'],
  ['facebook', 'Facebook (Link)'],
  ['linkedin', 'LinkedIn (Link)'],
]

function AkquiseStammSheet({
  open,
  zeile,
  onClose,
  onSaved,
}: {
  open: boolean
  zeile: AkquiseZeile
  onClose: () => void
  onSaved: (z: AkquiseZeile) => void
}) {
  const [werte, setWerte] = useState<AkquiseStammInput>({})
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!open) return
    const w: AkquiseStammInput = {}
    for (const [k] of TEXT_FELDER) w[k] = String(zeile[k as keyof AkquiseZeile] ?? '')
    w.typ = zeile.typ ?? 'unklar'
    w.groesse = zeile.groesse ?? ''
    w.welle = zeile.welle
    w.wiedervorlage = zeile.wiedervorlage ?? ''
    w.hinweis = zeile.hinweis ?? ''
    setWerte(w)
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps -- nur beim Öffnen vorbelegen

  const set = (k: keyof AkquiseStammInput, v: string) => setWerte((w) => ({ ...w, [k]: v }))

  async function speichern() {
    setBusy(true)
    const r = await speichereAkquiseStamm(zeile.id, werte)
    setBusy(false)
    if (!r.ok) return toast.error(r.message)
    onSaved(r.zeile)
    toast.success('Gespeichert')
    onClose()
  }

  return (
    <EditorSheet
      open={open}
      onClose={onClose}
      title="Verwaltung bearbeiten"
      subtitle={zeile.firma}
      primary={{ label: 'Speichern', onClick: () => void speichern(), busy, disabled: !werte.firma?.trim() }}
    >
      <div className="akq-form">
        {TEXT_FELDER.map(([k, label, typ]) => (
          <MockField key={k} label={label} required={k === 'firma'}>
            <MockInput type={typ ?? 'text'} value={werte[k] ?? ''} onChange={(e) => set(k, e.target.value)} />
          </MockField>
        ))}
        <MockField label="Typ">
          <MockSelect value={werte.typ ?? ''} onChange={(e) => set('typ', e.target.value)}>
            {Object.entries(TYP_LABEL).map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </MockSelect>
        </MockField>
        <MockField label="Größe">
          <MockSelect value={werte.groesse ?? ''} onChange={(e) => set('groesse', e.target.value)}>
            <option value="">Unbekannt</option>
            {Object.entries(GROESSE_LABEL).map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </MockSelect>
        </MockField>
        <MockField label="Welle">
          <MockSelect value={werte.welle ?? ''} onChange={(e) => set('welle', e.target.value)}>
            {Object.entries(WELLE_LABEL).map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </MockSelect>
        </MockField>
        <MockField label="Wiedervorlage">
          <MockInput type="date" value={werte.wiedervorlage ?? ''} onChange={(e) => set('wiedervorlage', e.target.value)} />
        </MockField>
        <MockField label="Hinweis">
          <MockTextarea rows={2} value={werte.hinweis ?? ''} onChange={(e) => set('hinweis', e.target.value)} />
        </MockField>
      </div>
    </EditorSheet>
  )
}
