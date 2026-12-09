'use client'

import type { ReactNode } from 'react'
import { MockCheckbox } from '@/components/mock-ui/MockCheckbox'
import { MockSegment } from '@/components/mock-ui/MockSegment'
import { MockSelect } from '@/components/mock-ui/MockForm'
import {
  GROESSE_LABEL,
  INTERESSE_LABEL,
  STAND_LABEL,
  STAND_REIHE,
  WELLE_LABEL,
  type AkquiseFilter,
  type FilterGruppe,
} from '@/lib/akquise/model'

/** Einzelwert-Gruppen: höchstens ein Wert im Array. */
export function einzelWert(f: AkquiseFilter, g: FilterGruppe): string {
  return (f[g] as string[])[0] ?? ''
}
export function mitEinzelWert(f: AkquiseFilter, g: FilterGruppe, wert: string): AkquiseFilter {
  return { ...f, [g]: wert ? [wert] : [] }
}

/** „Schritte“/„Kontakt“: mehrere unabhängige Bedingungen in einem Array (UND). */
function dimWert(liste: string[], optionen: readonly string[]): string {
  return liste.find((w) => optionen.includes(w)) ?? ''
}
function mitDimWert<G extends 'schritte' | 'kontakt'>(f: AkquiseFilter, g: G, optionen: readonly string[], wert: string): AkquiseFilter {
  const rest = (f[g] as string[]).filter((w) => !optionen.includes(w))
  return { ...f, [g]: wert ? [...rest, wert] : rest }
}

const DIM_BRIEF = ['brief_offen', 'brief_raus'] as const
const DIM_MAIL = ['mail_offen', 'mail_raus'] as const
const DIM_ANRUF = ['nie_angerufen', 'angerufen'] as const
const DIM_EMAIL = ['email', 'keine_email'] as const
/** Typ: Rest ist „unklar“ (Google-Eintrag ohne klaren Beleg) — als Häkchen statt Auswahlliste. */
const TYP_SICHER_HV = ['verwaltung', 'verwaltung_makler'] as const

function Abschnitt({ titel, children }: { titel: string; children: ReactNode }) {
  return (
    <section className="akq-fsec">
      <div className="form-section-h">{titel}</div>
      <div className="akq-fsec-inhalt">{children}</div>
    </section>
  )
}

function Zeile({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="akq-fzeile">
      <span className="akq-flabel">{label}</span>
      <div className="akq-fctrl">{children}</div>
    </div>
  )
}

/**
 * Filterblatt: je Gruppe das passende Bedienelement (Häkchenliste, Umschalter, Auswahlliste).
 * Bewusst schlank: Branche, Google-Bewertung, Ergebnis, Telefon/Social fehlen —
 * nach Datenlage ohne Nutzen (fast alle haben Telefon, Ergebnis = Stand, Branche = Google-Kategorie).
 * `anzahl(f)` = Treffer, wenn dieser Filter gälte (für Zahlen in Listen).
 */
export function AkquiseFilterBlatt({
  wert,
  onChange,
  anzahl,
}: {
  wert: AkquiseFilter
  onChange: (f: AkquiseFilter) => void
  anzahl: (f: AkquiseFilter) => number
}) {
  const auswahl = (g: FilterGruppe, optionen: Array<[string, string]>, alleText = 'Alle') => (
    <MockSelect value={einzelWert(wert, g)} onChange={(e) => onChange(mitEinzelWert(wert, g, e.target.value))}>
      <option value="">{alleText}</option>
      {optionen.map(([w, l]) => (
        <option key={w} value={w}>
          {l} ({anzahl(mitEinzelWert(wert, g, w))})
        </option>
      ))}
    </MockSelect>
  )

  const umschalter = (
    aktuell: string,
    optionen: Array<[string, string]>,
    setzen: (v: string) => void,
    label: string
  ) => (
    <MockSegment
      aria-label={label}
      value={aktuell}
      onChange={setzen}
      options={[{ value: '', label: 'Egal' }, ...optionen.map(([value, l]) => ({ value, label: l }))]}
    />
  )

  const schritt = (label: string, optionen: readonly [string, string], texte: [string, string]) => (
    <Zeile label={label}>
      {umschalter(
        dimWert(wert.schritte, optionen),
        [
          [optionen[0], texte[0]],
          [optionen[1], texte[1]],
        ],
        (v) => onChange(mitDimWert(wert, 'schritte', optionen, v)),
        label
      )}
    </Zeile>
  )

  const nurHv = TYP_SICHER_HV.every((t) => wert.typ.includes(t)) && wert.typ.length === TYP_SICHER_HV.length

  return (
    <div className="akq-filterblatt">
      <Abschnitt titel="Stand">
        <div className="akq-fchecks">
          {STAND_REIHE.map((s) => {
            const an = wert.stand.includes(s)
            const neu = an ? wert.stand.filter((x) => x !== s) : [...wert.stand, s]
            return (
              <label key={s} className="akq-fcheck">
                <MockCheckbox checked={an} onChange={() => onChange({ ...wert, stand: neu })} />
                <span>{STAND_LABEL[s]}</span>
                <span className="akq-fzahl">{anzahl({ ...wert, stand: [s] })}</span>
              </label>
            )
          })}
        </div>
      </Abschnitt>

      <Abschnitt titel="Fortschritt">
        {schritt('Brief', DIM_BRIEF, ['Offen', 'Verschickt'])}
        {schritt('Mail', DIM_MAIL, ['Offen', 'Verschickt'])}
        {schritt('Anruf', DIM_ANRUF, ['Noch nicht', 'Erfolgt'])}
        <Zeile label="Wiedervorlage">
          {umschalter(
            einzelWert(wert, 'wiedervorlage'),
            [
              ['faellig', 'Fällig'],
              ['woche', '7 Tage'],
              ['keine', 'Keine'],
            ],
            (v) => onChange(mitEinzelWert(wert, 'wiedervorlage', v)),
            'Wiedervorlage'
          )}
        </Zeile>
      </Abschnitt>

      <Abschnitt titel="Interesse nach der Mail">
        <Zeile label="Interesse">
          {auswahl('interesse', [['heiss', 'Heiß (zuerst anrufen)'], ...(Object.entries(INTERESSE_LABEL) as Array<[string, string]>)])}
        </Zeile>
      </Abschnitt>

      <Abschnitt titel="Verwaltung">
        <Zeile label="Größe">{auswahl('groesse', [...Object.entries(GROESSE_LABEL), ['unbekannt', 'Unbekannt']])}</Zeile>
        <Zeile label="Gebiet">
          {umschalter(
            einzelWert(wert, 'gebiet'),
            [
              ['muenchen', 'München'],
              ['umland', 'Umland'],
            ],
            (v) => onChange(mitEinzelWert(wert, 'gebiet', v)),
            'Gebiet'
          )}
        </Zeile>
        <Zeile label="E-Mail">
          {umschalter(
            dimWert(wert.kontakt, DIM_EMAIL),
            [
              ['email', 'Vorhanden'],
              ['keine_email', 'Fehlt'],
            ],
            (v) => onChange(mitDimWert(wert, 'kontakt', DIM_EMAIL, v)),
            'E-Mail'
          )}
        </Zeile>
        <div className="akq-fchecks">
          <label className="akq-fcheck">
            <MockCheckbox
              checked={nurHv}
              onChange={() => onChange({ ...wert, typ: nurHv ? [] : [...TYP_SICHER_HV] })}
            />
            <span>Nur sicher erkannte Hausverwaltungen</span>
            <span className="akq-fzahl">{anzahl({ ...wert, typ: [...TYP_SICHER_HV] })}</span>
          </label>
        </div>
      </Abschnitt>

      <Abschnitt titel="Brief-Planung">
        <Zeile label="Brief-Welle">{auswahl('welle', Object.entries(WELLE_LABEL))}</Zeile>
      </Abschnitt>
    </div>
  )
}
