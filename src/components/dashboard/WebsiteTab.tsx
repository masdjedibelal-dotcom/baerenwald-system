'use client'

import { useEffect, useState } from 'react'
import { MockSegment } from '@/components/mock-ui/MockSegment'
import { formatNumber } from '@/lib/format/geld-datum'
import type { WebsiteDetails, WebsiteTeil } from '@/lib/ki-hub/sources/posthog'
import { ladeWebsiteDetails } from '@/app/(dashboard)/website-actions'

/** Abschnitt-IDs der Startseite → Namen */
const ABSCHNITT: Record<string, string> = {
  wer: 'Wer wir sind',
  praxisfall: 'So arbeiten Sie mit uns (Praxisfall)',
  portal: 'Jeder sieht, was ihn betrifft',
  nutzen: 'Mehr Zeit für Ihre Eigentümer',
  regeln: 'Ihre Regeln',
  praxisfaelle: 'Praxisfälle',
  'per-mail': 'Lieber per E-Mail',
  geschichte: 'Woher wir kommen',
  problem: 'Fallbeispiel Wasserschaden (alt)',
  leistungen: 'Was wir übernehmen',
  ablauf: 'So arbeiten wir',
  haus: 'Alles zum Haus (Funktionen)',
  rollen: 'Für alle Beteiligten',
  'was-teo-ist': 'Was TEO ist',
  start: 'So fangen wir an',
  faq: 'Häufige Fragen',
  ratgeber: 'Ratgeber',
  kontakt: 'Kontakt',
}

const SEITE: Record<string, string> = { '/': 'Startseite', '/rechner': 'Anfrage', '/kontakt': 'Anfrage', '/impressum': 'Impressum', '/datenschutz': 'Datenschutz', '/ratgeber': 'Ratgeber', '/so-arbeiten-wir': 'So arbeiten wir', '/das-portal': 'Portal', '/ueber-uns': 'Über uns' }

function zeit(s: number | null): string {
  if (s == null) return '—'
  if (s < 60) return `${s} Sek.`
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')} Min.`
}
const z = (n: number | null | undefined) => (n == null ? '—' : formatNumber(n))

function Kpi({ label, wert, detail }: { label: string; wert: string; detail?: string }) {
  return (
    <div className="mkt-kpi">
      <div className="mkt-kpi-label">{label}</div>
      <div className="mkt-kpi-row">
        <span className={`mkt-kpi-val${wert === '—' ? ' muted' : ''}`}>{wert}</span>
        {detail ? <span className="mkt-kpi-detail">{detail}</span> : null}
      </div>
    </div>
  )
}

function Liste({ titel, spalte, zeilen }: { titel: string; spalte: string; zeilen: Array<WebsiteTeil & { extra?: string }> }) {
  if (!zeilen.length) return null
  const max = Math.max(...zeilen.map((x) => x.besucher), 1)
  return (
    <div className="ads-teil">
      <div className="ads-teil-kopf">
        <strong>{titel}</strong>
        <span>{spalte}</span>
      </div>
      <ul>
        {zeilen.map((x) => (
          <li key={x.label}>
            <span className="ads-teil-label">{x.label}</span>
            <span className="ads-balken" aria-hidden>
              <span style={{ width: `${Math.round((x.besucher / max) * 100)}%` }} />
            </span>
            <span className="ads-teil-zahl">
              {formatNumber(x.besucher)}
              {x.extra ? ` · ${x.extra}` : ''}
            </span>
          </li>
        ))}
      </ul>
    </div>
  )
}

/** Dashboard „Marketing“ → Reiter „Website“: woher, wo, was gelesen, wie lange (PostHog, nur mit Einwilligung). */
export function WebsiteTab() {
  const [tage, setTage] = useState<'7' | '30' | '90'>('30')
  const [daten, setDaten] = useState<WebsiteDetails | null>(null)
  const [fehler, setFehler] = useState<string | null>(null)

  useEffect(() => {
    let aktiv = true
    setDaten(null)
    setFehler(null)
    void ladeWebsiteDetails(Number(tage)).then((r) => {
      if (!aktiv) return
      if (r.ok) setDaten(r.daten)
      else setFehler(r.message)
    })
    return () => {
      aktiv = false
    }
  }, [tage])

  return (
    <div className="ads-tab">
      <div className="ads-kopf">
        <MockSegment<'7' | '30' | '90'>
          aria-label="Zeitraum"
          value={tage}
          onChange={setTage}
          options={[
            { value: '7', label: '7 Tage' },
            { value: '30', label: '30 Tage' },
            { value: '90', label: '90 Tage' },
          ]}
        />
        <span className="ads-konto">servus-teo.de · ohne Portal</span>
      </div>
      {fehler ? (
        <div className="social-leer">{fehler}</div>
      ) : !daten ? (
        <div className="social-leer">Wird geladen …</div>
      ) : (
        <>
          <div className="ads-werte">
            <Kpi label="Besucher" wert={z(daten.besucher)} detail={`${z(daten.aufrufe)} Seitenaufrufe`} />
            <Kpi label="Lesezeit je Seite" wert={zeit(daten.sekunden)} detail="Median" />
            <Kpi label="Scrolltiefe" wert={daten.scroll == null ? '—' : `${daten.scroll} %`} detail="Median" />
            <Kpi label="Anfrage begonnen" wert={z(daten.anfragenGestartet)} />
            <Kpi label="Anfragen abgeschickt" wert={z(daten.anfragen)} />
            <Kpi
              label="Abschlussquote"
              wert={daten.besucher ? `${((daten.anfragen / daten.besucher) * 100).toLocaleString('de-DE', { maximumFractionDigits: 1 })} %` : '—'}
              detail="Anfragen je Besucher"
            />
          </div>
          <p className="ads-hinweis">Gezählt werden nur Besucher, die Statistik-Cookies zugestimmt haben. Wer abgelehnt hat, fehlt hier, deshalb sind die echten Zahlen höher.</p>

          <div className="form-section-h">Woher, wo, womit</div>
          <div className="ads-teile">
            <Liste
              titel="Herkunft"
              spalte="Besucher · Anfragen"
              zeilen={daten.quellen.map((q) => ({ label: q.label, besucher: q.besucher, extra: q.anfragen || q.gestartet ? `${q.anfragen} (${q.gestartet} begonnen)` : undefined }))}
            />
            <Liste titel="Orte (ungefähr, nach IP)" spalte="Besucher" zeilen={daten.orte} />
            <Liste titel="Geräte" spalte="Besucher" zeilen={daten.geraete} />
            <Liste titel="Gelesene Abschnitte (Startseite)" spalte="Besucher" zeilen={daten.abschnitte.map((a) => ({ ...a, label: ABSCHNITT[a.label] ?? a.label }))} />
          </div>

          {daten.seiten.length ? (
            <>
              <div className="form-section-h">Meistgelesene Seiten</div>
              <Liste
                titel="Seite"
                spalte="Aufrufe · Scrolltiefe · Lesezeit"
                zeilen={daten.seiten.map((s) => ({
                  label: SEITE[s.pfad] ?? s.pfad,
                  besucher: s.aufrufe,
                  extra: `${s.scroll == null ? '—' : `${s.scroll} %`} · ${zeit(s.sekunden)}`,
                }))}
              />
            </>
          ) : null}
        </>
      )}
    </div>
  )
}
