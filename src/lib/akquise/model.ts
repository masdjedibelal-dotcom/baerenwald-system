/** Servus TEO Akquise: Hausverwaltungen ansprechen (Brief, Mail, Anruf) — gemeinsame Typen und Filter. */

export type AkquiseStand = 'offen' | 'angeschrieben' | 'im_gespraech' | 'termin' | 'kunde' | 'kein_interesse'

export const STAND_LABEL: Record<AkquiseStand, string> = {
  offen: 'Offen',
  angeschrieben: 'Angeschrieben',
  im_gespraech: 'Im Gespräch',
  termin: 'Termin / Objekt-Check',
  kunde: 'Kunde',
  kein_interesse: 'Kein Interesse',
}
export const STAND_REIHE: AkquiseStand[] = ['offen', 'angeschrieben', 'im_gespraech', 'termin', 'kunde', 'kein_interesse']

/** Anruf-Ergebnisse (wie bisher in der Excel). */
export const ERGEBNISSE = [
  'Interesse',
  'Termin vereinbart',
  'Objektbegehung vereinbart',
  'Rückruf',
  'Nicht erreicht',
  'Kein Interesse',
  'Schon Kunde',
] as const
export type AkquiseErgebnis = (typeof ERGEBNISSE)[number]

/** Welcher Stand folgt aus einem Anruf-Ergebnis (nie rückwärts, außer „Kein Interesse“). */
export function standNachErgebnis(alt: AkquiseStand, ergebnis: string): AkquiseStand {
  const ziel: AkquiseStand | null =
    ergebnis === 'Interesse' || ergebnis === 'Rückruf'
      ? 'im_gespraech'
      : ergebnis === 'Termin vereinbart' || ergebnis === 'Objektbegehung vereinbart'
        ? 'termin'
        : ergebnis === 'Kein Interesse'
          ? 'kein_interesse'
          : ergebnis === 'Schon Kunde'
            ? 'kunde'
            : null
  if (!ziel) return alt === 'offen' ? 'angeschrieben' : alt
  if (ziel === 'kein_interesse' || ziel === 'kunde') return ziel
  return STAND_REIHE.indexOf(ziel) > STAND_REIHE.indexOf(alt) ? ziel : alt
}

export const TYP_LABEL: Record<string, string> = {
  verwaltung: 'Hausverwaltung',
  verwaltung_makler: 'Verwaltung + Makler',
  makler: 'Makler',
  weg: 'WEG',
  unklar: 'Unklar',
  sonstiges: 'Sonstiges',
}

/** Google-Kategorie → verständliche Branche */
export const BRANCHE_LABEL: Record<string, string> = {
  service: 'Dienstleister',
  real_estate_agency: 'Immobilienbüro',
  corporate_office: 'Firmensitz',
  association_or_organization: 'Verband / Verein',
  consultant: 'Berater',
  finance: 'Finanzen',
  sonstige: 'Sonstige',
}
export function brancheKey(k: string | null | undefined): string {
  const t = (k ?? '').trim()
  return t && t in BRANCHE_LABEL ? t : 'sonstige'
}

export const GROESSE_LABEL: Record<string, string> = { klein: 'Klein', mittel: 'Mittel', gross: 'Groß' }

/** Brief-Welle: Auswahl für den Postversand (Welle 1 = erste 100 Briefe). */
export const WELLE_LABEL: Record<string, string> = { '1': 'Welle 1', spaeter: 'Später', offen: 'Noch nicht eingeplant', nein: 'Kein Brief' }

/** Grobe Lage aus der PLZ: München Stadt (80331–81929) oder Umland. */
export function gebietAusPlz(plz: string | null | undefined): 'muenchen' | 'umland' | null {
  const n = Number(String(plz ?? '').trim())
  if (!Number.isFinite(n) || n < 1000) return null
  return n >= 80331 && n <= 81929 ? 'muenchen' : 'umland'
}
export const GEBIET_LABEL = { muenchen: 'München Stadt', umland: 'Umland' } as const

export type AkquiseZeile = {
  id: string
  nr: number | null
  welle: string
  firma: string
  name_google: string | null
  strasse: string | null
  plz: string | null
  ort: string | null
  anschrift: string | null
  telefon: string | null
  website: string | null
  email: string | null
  email_quelle: string | null
  email_alternativen: string[] | null
  instagram: string | null
  facebook: string | null
  linkedin: string | null
  ansprechpartner: string | null
  impressum_url: string | null
  typ: string | null
  typ_grund: string | null
  google_kategorie: string | null
  bewertung: number | null
  bewertungen_anzahl: number | null
  maps_url: string | null
  groesse: string | null
  groesse_geschaetzt: boolean
  stand: AkquiseStand
  ergebnis: string | null
  notiz: string | null
  hinweis: string | null
  brief_am: string | null
  mail_am: string | null
  /** Stand der letzten Mail (Resend-Webhook): gesendet | zugestellt | geoeffnet | geklickt | verzoegert | unzustellbar | spam */
  mail_status: string | null
  mail_oeffnungen: number
  mail_klicks: number
  anrufe: number
  zuletzt_angerufen_am: string | null
  wiedervorlage: string | null
  kunde_id: string | null
  updated_at: string
}

export const AKQUISE_SPALTEN =
  'id, nr, welle, firma, name_google, strasse, plz, ort, anschrift, telefon, website, email, email_quelle, email_alternativen, instagram, facebook, linkedin, ansprechpartner, impressum_url, typ, typ_grund, google_kategorie, bewertung, bewertungen_anzahl, maps_url, groesse, groesse_geschaetzt, stand, ergebnis, notiz, hinweis, brief_am, mail_am, mail_status, mail_oeffnungen, mail_klicks, anrufe, zuletzt_angerufen_am, wiedervorlage, kunde_id, updated_at'

export type AkquiseAktivitaet = {
  id: string
  art: 'brief' | 'mail' | 'anruf' | 'notiz' | 'stand'
  ergebnis: string | null
  notiz: string | null
  erstellt_von_name: string | null
  created_at: string
}

/* ---------- Filter ---------- */

export type AkquiseFilter = {
  welle: string[]
  stand: AkquiseStand[]
  typ: string[]
  branche: string[]
  groesse: string[]
  gebiet: string[]
  kontakt: Array<'email' | 'keine_email' | 'telefon' | 'social'>
  schritte: Array<'brief_offen' | 'brief_raus' | 'mail_offen' | 'mail_raus' | 'nie_angerufen' | 'angerufen'>
  ergebnis: string[]
  wiedervorlage: Array<'faellig' | 'woche' | 'keine'>
  bewertung: Array<'4plus' | 'unter4' | 'ohne'>
}

export const LEERER_FILTER: AkquiseFilter = {
  welle: [],
  stand: [],
  typ: [],
  branche: [],
  groesse: [],
  gebiet: [],
  kontakt: [],
  schritte: [],
  ergebnis: [],
  wiedervorlage: [],
  bewertung: [],
}

export type FilterGruppe = keyof AkquiseFilter

function heuteIso(): string {
  return new Date().toISOString().slice(0, 10)
}

/**
 * Eine Zeile gegen eine Filtergruppe prüfen. Zwischen Gruppen: UND.
 * Innerhalb einer Gruppe: ODER (Stand, Typ …) — bei „Schritte“ und „Kontakt“ UND,
 * weil dort jeder Wert eine eigene Bedingung ist (Brief verschickt UND Mail offen).
 */
export function passtGruppe(z: AkquiseZeile, gruppe: FilterGruppe, werte: string[]): boolean {
  if (!werte.length) return true
  const heute = heuteIso()
  const inWoche = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10)
  const verknuepfung = gruppe === 'schritte' || gruppe === 'kontakt' ? 'every' : 'some'
  return werte[verknuepfung]((w) => {
    switch (gruppe) {
      case 'welle':
        return z.welle === w
      case 'stand':
        return z.stand === w
      case 'typ':
        return (z.typ ?? 'unklar') === w
      case 'branche':
        return brancheKey(z.google_kategorie) === w
      case 'groesse':
        return w === 'unbekannt' ? !z.groesse : z.groesse === w
      case 'gebiet':
        return gebietAusPlz(z.plz) === w
      case 'kontakt':
        if (w === 'email') return Boolean(z.email)
        if (w === 'keine_email') return !z.email
        if (w === 'telefon') return Boolean(z.telefon)
        return Boolean(z.instagram || z.facebook || z.linkedin)
      case 'schritte':
        if (w === 'brief_offen') return !z.brief_am
        if (w === 'brief_raus') return Boolean(z.brief_am)
        if (w === 'mail_offen') return !z.mail_am
        if (w === 'mail_raus') return Boolean(z.mail_am)
        if (w === 'nie_angerufen') return z.anrufe === 0
        return z.anrufe > 0
      case 'ergebnis':
        return z.ergebnis === w
      case 'wiedervorlage':
        if (w === 'faellig') return Boolean(z.wiedervorlage && z.wiedervorlage <= heute)
        if (w === 'woche') return Boolean(z.wiedervorlage && z.wiedervorlage <= inWoche)
        return !z.wiedervorlage
      case 'bewertung':
        if (w === 'ohne') return z.bewertung == null
        if (w === '4plus') return (z.bewertung ?? 0) >= 4
        return z.bewertung != null && z.bewertung < 4
      default:
        return true
    }
  })
}

export function filterAnwenden(zeilen: AkquiseZeile[], f: AkquiseFilter, suche: string): AkquiseZeile[] {
  const n = suche.trim().toLowerCase()
  const gruppen = (Object.keys(f) as FilterGruppe[]).filter((g) => f[g].length)
  return zeilen.filter((z) => {
    for (const g of gruppen) if (!passtGruppe(z, g, f[g] as string[])) return false
    if (!n) return true
    return [z.firma, z.name_google, z.ort, z.plz, z.telefon, z.email, z.ansprechpartner, z.anschrift]
      .filter(Boolean)
      .join(' ')
      .toLowerCase()
      .includes(n)
  })
}

/** Optionen je Filtergruppe (Label für Chip und Blatt). */
export const FILTER_GRUPPEN: Array<{ key: FilterGruppe; label: string; optionen: Array<[string, string]> }> = [
  { key: 'welle', label: 'Welle', optionen: Object.entries(WELLE_LABEL) },
  { key: 'stand', label: 'Stand', optionen: STAND_REIHE.map((s) => [s, STAND_LABEL[s]]) },
  { key: 'typ', label: 'Typ', optionen: Object.entries(TYP_LABEL) },
  { key: 'branche', label: 'Branche', optionen: Object.entries(BRANCHE_LABEL) },
  { key: 'groesse', label: 'Größe', optionen: [...Object.entries(GROESSE_LABEL), ['unbekannt', 'Unbekannt']] },
  { key: 'gebiet', label: 'Gebiet', optionen: Object.entries(GEBIET_LABEL) },
  {
    key: 'kontakt',
    label: 'Kontakt',
    optionen: [
      ['email', 'Mit E-Mail'],
      ['keine_email', 'Ohne E-Mail'],
      ['telefon', 'Mit Telefon'],
      ['social', 'Mit Instagram/Facebook/LinkedIn'],
    ],
  },
  {
    key: 'schritte',
    label: 'Schritte',
    optionen: [
      ['brief_offen', 'Brief noch offen'],
      ['brief_raus', 'Brief verschickt'],
      ['mail_offen', 'Mail noch offen'],
      ['mail_raus', 'Mail verschickt'],
      ['nie_angerufen', 'Noch nicht angerufen'],
      ['angerufen', 'Schon angerufen'],
    ],
  },
  { key: 'ergebnis', label: 'Ergebnis', optionen: ERGEBNISSE.map((e) => [e, e]) },
  {
    key: 'wiedervorlage',
    label: 'Wiedervorlage',
    optionen: [
      ['faellig', 'Heute fällig / überfällig'],
      ['woche', 'In den nächsten 7 Tagen'],
      ['keine', 'Ohne Wiedervorlage'],
    ],
  },
  {
    key: 'bewertung',
    label: 'Google-Bewertung',
    optionen: [
      ['4plus', '4 Sterne und mehr'],
      ['unter4', 'Unter 4 Sterne'],
      ['ohne', 'Ohne Bewertung'],
    ],
  },
]

/** Platzhalter in Akquise-Mails: {firma}, {ansprechpartner}. */
export function akquiseVorlageFuellen(text: string, z: Pick<AkquiseZeile, 'firma' | 'ansprechpartner'>): string {
  return text.replace(/\{firma\}/g, z.firma).replace(/\{ansprechpartner\}/g, z.ansprechpartner?.split(',')[0]?.trim() || '')
}
