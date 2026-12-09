'use client'

import { useCallback, useEffect, useState } from 'react'
import { MockSegment } from '@/components/mock-ui/MockSegment'
import { formatEuro, formatNumber } from '@/lib/format/geld-datum'
import type { AdsAufschluesselung, AdsSnapshot, AdsWebErgebnis, AdsWerte, AdsZeitraum } from '@/lib/dashboard/meta-ads'
import { ladeMetaAds } from '@/app/(dashboard)/ads-actions'

const STATUS: Record<string, string> = {
  ACTIVE: 'Aktiv',
  PAUSED: 'Pausiert',
  CAMPAIGN_PAUSED: 'Kampagne pausiert',
  ADSET_PAUSED: 'Anzeigengruppe pausiert',
  PENDING_REVIEW: 'In Prüfung',
  IN_PROCESS: 'Wird vorbereitet',
  PREAPPROVED: 'Vorab freigegeben',
  DISAPPROVED: 'Abgelehnt',
  WITH_ISSUES: 'Mit Problemen',
  PENDING_BILLING_INFO: 'Zahlungsdaten fehlen',
}

function zahl(n: number | null | undefined): string {
  return n == null ? '—' : formatNumber(Math.round(n))
}
function euro(n: number | null | undefined): string {
  return n == null ? '—' : formatEuro(n, { decimals: 2 })
}
function prozent(n: number | null | undefined): string {
  return n == null ? '—' : `${n.toLocaleString('de-DE', { maximumFractionDigits: 2 })} %`
}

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

function Werte({ w }: { w: AdsWerte | null }) {
  return (
    <div className="ads-werte">
      <Kpi label="Ausgaben" wert={euro(w?.ausgaben)} />
      <Kpi label="Reichweite" wert={zahl(w?.reichweite)} detail={w?.frequenz ? `Ø ${w.frequenz.toLocaleString('de-DE', { maximumFractionDigits: 1 })}× gesehen` : undefined} />
      <Kpi label="Impressionen" wert={zahl(w?.impressionen)} />
      <Kpi label="Link-Klicks" wert={zahl(w?.linkKlicks)} detail={w?.seitenaufrufe ? `${formatNumber(w.seitenaufrufe)} Seitenaufrufe` : undefined} />
      <Kpi label="Klickrate" wert={prozent(w?.ctr)} />
      <Kpi label="Kosten je Klick" wert={euro(w?.cpc)} detail={w?.cpm != null ? `${euro(w.cpm)} je 1.000 Impr.` : undefined} />
    </div>
  )
}

/** Ausgaben und was dafür reinkommt (Website über PostHog, nur Besucher mit Einwilligung). */
function Ergebnis({ w, web, metaLeads }: { w: AdsWerte | null; web: AdsWebErgebnis[] | null; metaLeads: number }) {
  const besucher = web ? web.reduce((n, z) => n + z.besucher, 0) : null
  const anfragen = web ? Math.max(web.reduce((n, z) => n + z.anfragen, 0), metaLeads) : metaLeads || null
  const proBesucher = w && besucher ? w.ausgaben / besucher : null
  const proAnfrage = w && anfragen ? w.ausgaben / anfragen : null
  return (
    <div className="ads-werte ads-ergebnis">
      <Kpi label="Ausgaben" wert={euro(w?.ausgaben)} />
      <Kpi label="Link-Klicks" wert={zahl(w?.linkKlicks)} detail={w?.cpc != null ? `${euro(w.cpc)} je Klick` : undefined} />
      <Kpi label="Website-Besucher" wert={zahl(besucher)} detail={proBesucher != null ? `${euro(proBesucher)} je Besucher` : undefined} />
      <Kpi label="Anfragen" wert={zahl(anfragen ?? 0)} detail={proAnfrage != null ? `${euro(proAnfrage)} je Anfrage` : undefined} />
    </div>
  )
}

function Aufteilung({ a }: { a: AdsAufschluesselung }) {
  if (!a.zeilen.length) return null
  const max = Math.max(...a.zeilen.map((z) => z.impressionen), 1)
  return (
    <div className="ads-teil">
      <div className="ads-teil-kopf">
        <strong>{a.titel}</strong>
        <span>Impr. · Klicks · Ausgaben</span>
      </div>
      <ul>
        {a.zeilen.map((z) => (
          <li key={z.label}>
            <span className="ads-teil-label">{z.label}</span>
            <span className="ads-balken" aria-hidden>
              <span style={{ width: `${Math.round((z.impressionen / max) * 100)}%` }} />
            </span>
            <span className="ads-teil-zahl">
              {zahl(z.impressionen)} · {zahl(z.linkKlicks)} · {euro(z.ausgaben)}
            </span>
          </li>
        ))}
      </ul>
    </div>
  )
}

/** Dashboard „Marketing“ → Reiter „Ads“: Meta-Kampagne (Facebook/Instagram) mit Kennzahlen je Anzeige. */
export function AdsTab() {
  const [zeitraum, setZeitraum] = useState<AdsZeitraum>('gesamt')
  const [daten, setDaten] = useState<AdsSnapshot | null>(null)

  const laden = useCallback(async (z: AdsZeitraum) => {
    setDaten(null)
    setDaten(await ladeMetaAds(z))
  }, [])

  useEffect(() => {
    void laden(zeitraum)
  }, [laden, zeitraum])

  return (
    <div className="ads-tab">
      <div className="ads-kopf">
        <MockSegment<AdsZeitraum>
          aria-label="Zeitraum"
          value={zeitraum}
          onChange={setZeitraum}
          options={[
            { value: '7', label: '7 Tage' },
            { value: '30', label: '30 Tage' },
            { value: 'gesamt', label: 'Gesamt' },
          ]}
        />
        {daten?.ok ? <span className="ads-konto">{daten.konto}</span> : null}
      </div>

      {!daten ? (
        <div className="social-leer">Wird geladen …</div>
      ) : !daten.ok ? (
        <div className="social-leer">
          {daten.message}
          {daten.grund !== 'fehler' ? (
            <>
              <br />
              Dafür braucht das CRM einen Meta-Zugang mit dem Recht „ads_read“ (Business-Einstellungen → Systembenutzer) als META_ADS_TOKEN und die Werbekonto-ID als META_AD_ACCOUNT_ID.
            </>
          ) : null}
        </div>
      ) : (
        <>
          <div className="form-section-h">Ausgaben und Ergebnis</div>
          <Ergebnis w={daten.gesamt} web={daten.web.ok ? daten.web.zeilen : null} metaLeads={daten.metaLeads} />
          <p className="ads-hinweis">
            Besucher und Anfragen zählt die Website über die Kennung der Anzeigen, aber nur bei Besuchern, die Statistik-Cookies zugestimmt haben. Die echten Zahlen liegen daher meist etwas höher.
            {!daten.web.ok ? ' Website-Daten gerade nicht verfügbar.' : ''}
          </p>

          <div className="form-section-h">Reichweite</div>
          <Werte w={daten.gesamt} />

          {daten.aufschluesselungen.some((a) => a.zeilen.length) ? (
            <>
              <div className="form-section-h">Wer, wo, wie</div>
              <div className="ads-teile">
                {daten.aufschluesselungen.map((a) => (
                  <Aufteilung key={a.titel} a={a} />
                ))}
              </div>
            </>
          ) : null}

          {daten.anzeigen.length ? <div className="form-section-h">Anzeigen</div> : null}
          {daten.anzeigen.length ? (
            <ul className="social-liste ads-liste">
              {daten.anzeigen.map((a) => (
                <li key={a.id} className="social-zeile">
                  <div className="social-kopf">
                    <span className="ads-bild" aria-hidden>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      {a.bild ? <img src={a.bild} alt="" /> : null}
                    </span>
                    <div className="social-name">
                      <strong>{a.name}</strong>
                      <span>
                        {STATUS[a.status] ?? a.status}
                        {a.kampagne ? ` · ${a.kampagne}` : ''}
                      </span>
                    </div>
                  </div>
                  <Werte w={a.werte} />
                  {(() => {
                    const code = a.name.trim().split(/[\s_–-]/)[0].toLowerCase()
                    const web = daten.web.ok ? daten.web.zeilen.filter((z) => z.anzeige.toLowerCase().split('-')[0] === code) : []
                    if (!web.length) return null
                    const b = web.reduce((n, z) => n + z.besucher, 0)
                    const f = web.reduce((n, z) => n + z.anfragen, 0)
                    return (
                      <p className="ads-hinweis">
                        Auf der Website: {formatNumber(b)} Besucher · {formatNumber(f)} Anfragen
                        {a.werte?.ausgaben && b ? ` · ${euro(a.werte.ausgaben / b)} je Besucher` : ''}
                      </p>
                    )
                  })()}
                </li>
              ))}
            </ul>
          ) : (
            <div className="social-leer">Keine Anzeigen im Werbekonto.</div>
          )}
        </>
      )}
    </div>
  )
}
