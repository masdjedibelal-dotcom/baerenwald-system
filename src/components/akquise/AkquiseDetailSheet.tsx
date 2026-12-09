'use client'

import { MockBtn, MockChip, MockIcon } from '@/components/mock-ui'
import { cn } from '@/lib/utils'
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
  INTERESSE_HEISS,
  INTERESSE_LABEL,
  WEB_ABSCHNITT_LABEL,
  interesse,
  mailProblem,
  mailStatusKurz,
  mailStatusTitel,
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

function dauer(s: number): string {
  return s >= 120 ? `${Math.round(s / 60)} Min.` : `${s} Sek.`
}

/** Interesse als Eigenschaften-Zeilen (nur echte Öffnungen/Besuche). */
function interesseZeilen(z: AkquiseZeile): Array<[string, string]> {
  const t: Array<[string, string]> = []
  if (z.mail_echte_oeffnungen) t.push(['Gelesen', `${z.mail_echte_oeffnungen}×` + (z.mail_oeffnung_tage > 1 ? ` an ${z.mail_oeffnung_tage} Tagen` : '') + (z.mail_netze > 1 ? ` · ${z.mail_netze} Orte` : '')])
  if (z.mail_echte_klicks) t.push(['Link geklickt', `${z.mail_echte_klicks}×`])
  if (z.web_besuche) t.push(['Website', [`${z.web_besuche}× besucht`, z.web_sekunden ? dauer(z.web_sekunden) : '', z.web_scroll_max ? `${z.web_scroll_max} % gescrollt` : ''].filter(Boolean).join(' · ')])
  if (z.web_abschnitte?.length) t.push(['Gelesen auf der Seite', z.web_abschnitte.map((a) => WEB_ABSCHNITT_LABEL[a] ?? a).join(', ')])
  if (z.mail_auto_oeffnungen) t.push(['Automatisch', `${z.mail_auto_oeffnungen}× (Scanner/Apple – zählt nicht)`])
  if (!t.length) t.push(['Stand', 'noch keine echte Öffnung'])
  return t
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
  const [autoZeigen, setAutoZeigen] = useState(false)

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

  const inter = interesse(z)
  const heuteYmd = new Date().toISOString().slice(0, 10)
  const links = (
    [
      ['Impressum', z.impressum_url],
      ['Instagram', z.instagram],
      ['Facebook', z.facebook],
      ['LinkedIn', z.linkedin],
      ['Google Maps', z.maps_url],
    ] as Array<[string, string | null]>
  ).filter((x): x is [string, string] => Boolean(x[1]))
  const autoAnzahl = (verlauf ?? []).filter((a) => a.art === 'auto').length
  const sichtbar = (verlauf ?? []).filter((a) => autoZeigen || a.art !== 'auto')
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
          {/* Lage auf einen Blick */}
          <div className="akq-lage">
            <span className={cn('akq-stand', `akq-stand--${z.stand}`)}>{STAND_LABEL[z.stand]}</span>
            {inter ? <span className={`akq-interesse akq-interesse--${inter}`}>{INTERESSE_LABEL[inter]}</span> : null}
            {z.wiedervorlage ? (
              <span className={cn('akq-lage-meta', z.wiedervorlage <= heuteYmd && 'akq-faellig')}>Wiedervorlage {formatDatum(z.wiedervorlage)}</span>
            ) : null}
          </div>

          {/* Die drei Schritte als gleich große Kacheln */}
          <div className="akq-kacheln">
            <MockBtn type="button" className={cn('akq-kachel', z.brief_am && 'erledigt')} onClick={() => onBriefUmschalten(z)}>
              <span className="akq-kachel-kopf">
                <MockIcon n={z.brief_am ? 'check' : 'file-text'} ctx="row" size={14} aria-hidden />
                Brief
              </span>
              <span className="akq-kachel-wert">{z.brief_am ? formatDatum(z.brief_am) : 'offen'}</span>
              <span className="akq-kachel-unter">{z.brief_am ? 'zum Zurücknehmen tippen' : 'als verschickt abhaken'}</span>
            </MockBtn>
            <MockBtn
              type="button"
              className={cn('akq-kachel', z.mail_am && 'erledigt', mailProblem(z) && 'problem', inter && INTERESSE_HEISS.includes(inter) && 'heiss')}
              title={z.mail_am ? mailStatusTitel(z) : undefined}
              onClick={() => onMail(z.id)}
            >
              <span className="akq-kachel-kopf">
                <MockIcon n={z.mail_am ? 'check' : 'mail'} ctx="row" size={14} aria-hidden />
                Mail
              </span>
              <span className="akq-kachel-wert">{z.mail_am ? formatDatum(z.mail_am) : 'offen'}</span>
              <span className="akq-kachel-unter">{z.mail_am ? mailStatusKurz(z) || 'verschickt' : z.email ? 'jetzt schreiben' : 'Adresse fehlt'}</span>
            </MockBtn>
            <MockBtn type="button" className={cn('akq-kachel', z.anrufe > 0 && 'erledigt')} onClick={() => onAnruf(z.id)}>
              <span className="akq-kachel-kopf">
                <MockIcon n="phone" ctx="row" size={14} aria-hidden />
                Anruf
              </span>
              <span className="akq-kachel-wert">{z.anrufe > 0 ? `${z.anrufe}×` : 'offen'}</span>
              <span className="akq-kachel-unter">{z.ergebnis || (z.anrufe > 0 ? 'erfasst' : 'erfassen')}</span>
            </MockBtn>
          </div>

          <section className="akq-block">
            <div className="form-section-h">Stand</div>
            <div className="chiprow akq-stand-wahl">
              {STAND_REIHE.map((s) => (
                <MockChip key={s} active={z.stand === s} onClick={() => void stand(s)}>
                  {STAND_LABEL[s]}
                </MockChip>
              ))}
            </div>
          </section>

          {inter ? (
            <section className="akq-block">
              <div className="form-section-h">Interesse nach der Mail</div>
              <div className="props">
                {interesseZeilen(z).map(([l, v]) => (
                  <MockProp key={l} label={l}>
                    {v}
                  </MockProp>
                ))}
              </div>
            </section>
          ) : null}

          <section className="akq-block">
            <div className="form-section-h">Kontakt</div>
            <div className="props">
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
              <MockProp label="Adresse">{adresse || '—'}</MockProp>
              {links.length ? (
                <MockProp label="Links" link>
                  <span className="akq-social">
                    {links.map(([l, h]) => (
                      <Ext key={l} href={h}>
                        {l}
                      </Ext>
                    ))}
                  </span>
                </MockProp>
              ) : null}
            </div>
          </section>

          <section className="akq-block">
            <div className="form-section-h">Notiz</div>
            <MockTextarea rows={3} value={notiz} onChange={(e) => setNotiz(e.target.value)} onBlur={() => void notizSpeichern()} placeholder="Wird beim Verlassen des Felds gespeichert" />
          </section>

          <details className="form-mehr">
            <summary className="form-mehr__summary">Einordnung und Herkunft</summary>
            <div className="form-mehr__body props">
              <MockProp label="Typ">
                {TYP_LABEL[z.typ ?? 'unklar'] ?? z.typ}
                {z.typ_grund ? <span className="akq-quelle"> · {z.typ_grund}</span> : null}
              </MockProp>
              <MockProp label="Branche (Google)">{BRANCHE_LABEL[brancheKey(z.google_kategorie)]}</MockProp>
              <MockProp label="Größe">
                {z.groesse ? `${GROESSE_LABEL[z.groesse] ?? z.groesse}${z.groesse_geschaetzt ? ' (geschätzt)' : ''}` : 'unbekannt'}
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
            </div>
          </details>

          <section className="akq-block">
            <div className="form-section-h">Verlauf</div>
            {verlauf == null ? (
              <p className="akq-hinweis">Wird geladen…</p>
            ) : verlauf.length === 0 ? (
              <p className="akq-hinweis">Noch nichts passiert.</p>
            ) : (
              <>
                <ul className="akq-zeitleiste">
                  {sichtbar.map((a) => (
                    <li key={a.id} className={`akq-zl akq-zl--${a.art}`}>
                      <span className="akq-zl-punkt" aria-hidden />
                      <div className="akq-zl-inhalt">
                        <div className="akq-zl-kopf">
                          <strong>
                            {ART_LABEL[a.art] ?? a.art}
                            {a.ergebnis ? <span className="akq-zl-ergebnis"> · {a.ergebnis}</span> : null}
                          </strong>
                          <time>{formatDatumZeit(a.created_at)}</time>
                        </div>
                        {a.notiz || a.erstellt_von_name ? (
                          <div className="akq-zl-text">
                            {a.notiz}
                            {a.erstellt_von_name ? <span className="akq-quelle">{a.notiz ? ' · ' : ''}{a.erstellt_von_name}</span> : null}
                          </div>
                        ) : null}
                      </div>
                    </li>
                  ))}
                </ul>
                {autoAnzahl > 0 ? (
                  <MockBtn type="button" className="akq-zl-auto" onClick={() => setAutoZeigen((v) => !v)}>
                    {autoZeigen ? 'Automatische Aufrufe ausblenden' : `${autoAnzahl} automatische Aufrufe (Scanner) anzeigen`}
                  </MockBtn>
                ) : null}
              </>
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
