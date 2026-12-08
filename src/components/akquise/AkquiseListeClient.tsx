'use client'

import { MockBtn, MockChip, MockEmpty, MockIcon, MockPager, MockSortHead } from '@/components/mock-ui'
import { MockPopover, MockPopoverMenu, type MockPopoverItem } from '@/components/mock-ui/MockPopover'
import { MockInput } from '@/components/mock-ui/MockForm'
import { EditorSheet } from '@/components/surfaces/EditorSheet'
import { ListInfiniteSentinel } from '@/components/layout/mock'
import { ListRowCheck } from '@/components/ui/ListRowCheck'
import { toast } from '@/components/ui/app-toast'
import { useIsMobile } from '@/hooks/useIsMobile'
import { useListPage } from '@/hooks/useListPage'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { cn } from '@/lib/utils'
import { formatDatum } from '@/lib/format/geld-datum'
import { setzeBrief } from '@/app/(dashboard)/akquise/actions'
import {
  FILTER_GRUPPEN,
  GROESSE_LABEL,
  LEERER_FILTER,
  STAND_LABEL,
  STAND_REIHE,
  TYP_LABEL,
  filterAnwenden,
  passtGruppe,
  type AkquiseFilter,
  type AkquiseZeile,
  type FilterGruppe,
} from '@/lib/akquise/model'
import { AkquiseDetailSheet } from '@/components/akquise/AkquiseDetailSheet'
import { AkquiseAnrufSheet, AkquiseMailSheet } from '@/components/akquise/AkquiseAktionSheets'

const FILTER_SPEICHER = 'crm.akquise.filter.v1'
const STANDARD_FILTER: AkquiseFilter = { ...LEERER_FILTER, welle: ['1'] }

type SortCol = 'firma' | 'ort' | 'stand' | 'wiedervorlage'

function kurzDatum(iso: string | null): string {
  return iso ? formatDatum(iso).replace(/\.\d{4}$/, '.') : ''
}

/** Mail-Stand aus dem Resend-Webhook – kurz für den Knopf, lang für den Tooltip. */
function mailProblem(z: AkquiseZeile): boolean {
  return z.mail_status === 'unzustellbar' || z.mail_status === 'spam'
}

function mailStatusKurz(z: AkquiseZeile): string {
  switch (z.mail_status) {
    case 'zugestellt':
      return 'zugestellt'
    case 'verzoegert':
      return 'verzögert'
    case 'geoeffnet':
      return z.mail_oeffnungen > 1 ? `geöffnet ${z.mail_oeffnungen}×` : 'geöffnet'
    case 'geklickt':
      return z.mail_klicks > 1 ? `geklickt ${z.mail_klicks}×` : 'geklickt'
    case 'unzustellbar':
      return 'unzustellbar'
    case 'spam':
      return 'Spam'
    default:
      return ''
  }
}

function mailStatusTitel(z: AkquiseZeile): string {
  const teile = [`Mail verschickt am ${kurzDatum(z.mail_am ?? '')}`]
  if (z.mail_status === 'unzustellbar') teile.push('nicht zugestellt (Bounce)')
  else if (z.mail_status === 'spam') teile.push('vom Empfänger als Spam markiert')
  else if (z.mail_status && z.mail_status !== 'gesendet') teile.push('zugestellt')
  if (z.mail_oeffnungen > 0) teile.push(`${z.mail_oeffnungen}× geöffnet`)
  if (z.mail_klicks > 0) teile.push(`${z.mail_klicks}× auf einen Link geklickt`)
  return teile.join(' · ')
}

export function AkquiseListeClient({ start }: { start: AkquiseZeile[] }) {
  const isMobile = useIsMobile()
  const [zeilen, setZeilen] = useState<AkquiseZeile[]>(start)
  const [filter, setFilter] = useState<AkquiseFilter>(STANDARD_FILTER)
  const [suche, setSuche] = useState('')
  const [blatt, setBlatt] = useState<FilterGruppe | 'alle' | null>(null)
  /** Einzelner Filter: kleines Popover am Chip, wirkt sofort. Nur „Alle Filter“ öffnet das Blatt. */
  const [pop, setPop] = useState<FilterGruppe | null>(null)
  const chipRefs = useRef<Partial<Record<FilterGruppe, HTMLSpanElement | null>>>({})
  const popAnker = useRef<HTMLElement | null>(null)
  const [entwurf, setEntwurf] = useState<AkquiseFilter>(STANDARD_FILTER)
  const [selected, setSelected] = useState<Record<string, boolean>>({})
  const [sortCol, setSortCol] = useState<SortCol | null>(null)
  const [sortDir, setSortDir] = useState<1 | -1>(1)
  const [detailId, setDetailId] = useState<string | null>(null)
  const [anrufId, setAnrufId] = useState<string | null>(null)
  const [mailId, setMailId] = useState<string | null>(null)
  const [bulkPending, setBulkPending] = useState(false)

  // Filter merken (pro Browser)
  useEffect(() => {
    try {
      const raw = localStorage.getItem(FILTER_SPEICHER)
      if (raw) setFilter({ ...LEERER_FILTER, ...(JSON.parse(raw) as Partial<AkquiseFilter>) })
    } catch {
      /* ohne Speicher: Standard */
    }
  }, [])
  useEffect(() => {
    try {
      localStorage.setItem(FILTER_SPEICHER, JSON.stringify(filter))
    } catch {
      /* egal */
    }
  }, [filter])

  const ersetze = useCallback((neu: AkquiseZeile[]) => {
    if (!neu.length) return
    const map = new Map(neu.map((z) => [z.id, z]))
    setZeilen((alt) => alt.map((z) => map.get(z.id) ?? z))
  }, [])

  const gefiltert = useMemo(() => {
    const f = filterAnwenden(zeilen, filter, suche)
    if (!sortCol) return f
    const key: Record<SortCol, (z: AkquiseZeile) => string> = {
      firma: (z) => z.firma.toLowerCase(),
      ort: (z) => `${z.plz ?? ''} ${z.ort ?? ''}`,
      stand: (z) => String(STAND_REIHE.indexOf(z.stand)).padStart(2, '0'),
      wiedervorlage: (z) => z.wiedervorlage ?? '9999',
    }
    const fn = key[sortCol]
    return [...f].sort((a, b) => (fn(a) < fn(b) ? -sortDir : fn(a) > fn(b) ? sortDir : 0))
  }, [zeilen, filter, suche, sortCol, sortDir])

  const kennzahlen = useMemo(() => {
    const heute = new Date().toISOString().slice(0, 10)
    let brief = 0
    let mail = 0
    let geoeffnet = 0
    let geklickt = 0
    let probleme = 0
    let anruf = 0
    let faellig = 0
    for (const z of gefiltert) {
      if (z.brief_am) brief++
      if (z.mail_am) mail++
      if (z.mail_oeffnungen > 0 || z.mail_status === 'geoeffnet' || z.mail_status === 'geklickt') geoeffnet++
      if (z.mail_klicks > 0 || z.mail_status === 'geklickt') geklickt++
      if (z.mail_status === 'unzustellbar' || z.mail_status === 'spam') probleme++
      if (z.anrufe > 0) anruf++
      if (z.wiedervorlage && z.wiedervorlage <= heute) faellig++
    }
    return { brief, mail, geoeffnet, geklickt, probleme, anruf, faellig }
  }, [gefiltert])

  const aktiveFilter = (Object.keys(filter) as FilterGruppe[]).reduce((n, g) => n + (filter[g].length ? 1 : 0), 0)

  const { pageItems, infiniteItems, hasMore, loadMore, visibleCount, pageIndex, totalPages, total, pageSize, setPageIndex } =
    useListPage(gefiltert, 25, `${JSON.stringify(filter)}|${suche}|${sortCol}|${sortDir}`)
  const anzeige = isMobile ? infiniteItems : pageItems

  function oeffneBlatt(g: FilterGruppe | 'alle') {
    setPop(null)
    setEntwurf(filter)
    setBlatt(g)
  }

  function oeffnePop(g: FilterGruppe) {
    if (pop === g) return setPop(null)
    popAnker.current = chipRefs.current[g] ?? null
    setPop(g)
  }

  /** Popover: Wert direkt im aktiven Filter an-/abwählen. */
  function popUmschalten(g: FilterGruppe, wert: string) {
    setFilter((f) => {
      const liste = f[g] as string[]
      const neu = liste.includes(wert) ? liste.filter((x) => x !== wert) : [...liste, wert]
      return { ...f, [g]: neu }
    })
  }

  function umschalten(g: FilterGruppe, wert: string) {
    setEntwurf((f) => {
      const liste = f[g] as string[]
      const neu = liste.includes(wert) ? liste.filter((x) => x !== wert) : [...liste, wert]
      return { ...f, [g]: neu }
    })
  }

  /** Treffer, wenn der Entwurf angewendet würde (für „Anwenden (n)“). */
  const entwurfTreffer = useMemo(() => (blatt ? filterAnwenden(zeilen, entwurf, suche).length : 0), [blatt, zeilen, entwurf, suche])

  /** Anzahl je Option innerhalb der übrigen Filter — zeigt, was eine Auswahl bringt. */
  function optionAnzahl(g: FilterGruppe, wert: string, basis: AkquiseFilter = entwurf): number {
    const ohne = { ...basis, [g]: [] }
    return filterAnwenden(zeilen, ohne, suche).filter((z) => passtGruppe(z, g, [wert])).length
  }

  async function briefUmschalten(z: AkquiseZeile) {
    const an = !z.brief_am
    ersetze([{ ...z, brief_am: an ? new Date().toISOString().slice(0, 10) : null }])
    const r = await setzeBrief([z.id], an)
    if (!r.ok) {
      ersetze([z])
      toast.error(r.message)
      return
    }
    ersetze(r.zeilen)
  }

  const ausgewaehlt = useMemo(() => gefiltert.filter((z) => selected[z.id]), [gefiltert, selected])

  async function bulkBrief() {
    setBulkPending(true)
    const r = await setzeBrief(
      ausgewaehlt.map((z) => z.id),
      true
    )
    setBulkPending(false)
    if (!r.ok) {
      toast.error(r.message)
      return
    }
    ersetze(r.zeilen)
    setSelected({})
    toast.success(r.zeilen.length === 1 ? 'Brief abgehakt' : `${r.zeilen.length} Briefe abgehakt`)
  }

  const alleGewaehlt = gefiltert.length > 0 && gefiltert.every((z) => selected[z.id])
  const toggleAlle = () => {
    if (alleGewaehlt) return setSelected({})
    setSelected(Object.fromEntries(gefiltert.map((z) => [z.id, true])))
  }

  function toggleSort(c: SortCol) {
    if (sortCol === c) setSortDir((d) => (d === 1 ? -1 : 1))
    else {
      setSortCol(c)
      setSortDir(1)
    }
  }

  const detailIndex = detailId ? gefiltert.findIndex((z) => z.id === detailId) : -1
  const detail = detailId ? (zeilen.find((z) => z.id === detailId) ?? null) : null
  const anrufZeile = anrufId ? (zeilen.find((z) => z.id === anrufId) ?? null) : null
  const mailZeile = mailId ? (zeilen.find((z) => z.id === mailId) ?? null) : null

  const gruppenFuerBlatt = blatt === 'alle' ? FILTER_GRUPPEN : FILTER_GRUPPEN.filter((g) => g.key === blatt)

  function schrittZellen(z: AkquiseZeile) {
    return (
      <>
        <MockBtn
          type="button"
          sm
          kind="ghost"
          className={cn('akq-schritt', z.brief_am && 'erledigt')}
          title={z.brief_am ? 'Brief verschickt – nochmal klicken nimmt das Häkchen zurück' : 'Brief als verschickt abhaken'}
          onClick={(e) => {
            e.stopPropagation()
            void briefUmschalten(z)
          }}
        >
          {z.brief_am ? <MockIcon n="check" ctx="row" size={14} aria-hidden /> : null}
          {z.brief_am ? kurzDatum(z.brief_am) : 'Brief'}
        </MockBtn>
        <MockBtn
          type="button"
          sm
          kind="ghost"
          className={cn('akq-schritt', z.mail_am && 'erledigt', mailProblem(z) && 'problem')}
          title={z.mail_am ? mailStatusTitel(z) : z.email ? `Mail an ${z.email} schreiben` : 'Mail schreiben (Adresse fehlt noch)'}
          onClick={(e) => {
            e.stopPropagation()
            setMailId(z.id)
          }}
        >
          {z.mail_am ? <MockIcon n="check" ctx="row" size={14} aria-hidden /> : <MockIcon n="mail" ctx="row" size={14} aria-hidden />}
          {z.mail_am ? kurzDatum(z.mail_am) : 'Mail'}
          {z.mail_am && mailStatusKurz(z) ? <span className="akq-mailstatus">{mailStatusKurz(z)}</span> : null}
        </MockBtn>
        <MockBtn
          type="button"
          sm
          kind="ghost"
          className={cn('akq-schritt', z.anrufe > 0 && 'erledigt')}
          title="Anruf erfassen"
          onClick={(e) => {
            e.stopPropagation()
            setAnrufId(z.id)
          }}
        >
          <MockIcon n="phone" ctx="row" size={14} aria-hidden />
          {z.anrufe > 0 ? `${z.anrufe}×` : 'Anruf'}
        </MockBtn>
      </>
    )
  }

  return (
    <div className="akq">
      <div className="akq-suche">
        <div className="input">
          <MockIcon ctx="default" n="search" />
          <MockInput type="search" value={suche} onChange={(e) => setSuche(e.target.value)} placeholder="Firma, Ort, Telefon, E-Mail, Ansprechpartner…" />
        </div>
      </div>

      <div className="akq-filterleiste" role="group" aria-label="Filter">
        <MockChip active={aktiveFilter > 0} icon="filter" onClick={() => oeffneBlatt('alle')}>
          {aktiveFilter ? `Filter (${aktiveFilter})` : 'Alle Filter'}
        </MockChip>
        {FILTER_GRUPPEN.map((g) => {
          const n = filter[g.key].length
          const text = n === 1 ? (g.optionen.find(([w]) => w === filter[g.key][0])?.[1] ?? g.label) : n > 1 ? `${g.label} (${n})` : g.label
          return (
            <span key={g.key} ref={(el) => { chipRefs.current[g.key] = el }} style={{ display: 'inline-flex' }}>
              <MockChip active={n > 0 || pop === g.key} onClick={() => oeffnePop(g.key)}>
                {text}
              </MockChip>
            </span>
          )
        })}
        {aktiveFilter ? (
          <MockBtn type="button" sm kind="ghost" onClick={() => setFilter(LEERER_FILTER)}>
            Zurücksetzen
          </MockBtn>
        ) : null}
      </div>

      <p className="akq-summe">
        <strong>{gefiltert.length}</strong> Verwaltungen · Brief {kennzahlen.brief} · Mail {kennzahlen.mail}
        {kennzahlen.mail ? ` (geöffnet ${kennzahlen.geoeffnet} · geklickt ${kennzahlen.geklickt}${kennzahlen.probleme ? ` · unzustellbar/Spam ${kennzahlen.probleme}` : ''})` : ''} · angerufen {kennzahlen.anruf}
        {kennzahlen.faellig ? (
          <>
            {' · '}
            <span className="akq-faellig">{kennzahlen.faellig} Wiedervorlage fällig</span>
          </>
        ) : null}
      </p>

      {ausgewaehlt.length ? (
        <div className="bulkbar">
          <span className="bulkbar-count">
            <b>{ausgewaehlt.length}</b> ausgewählt
          </span>
          <div className="bulkbar-scroll">
            <div className="bulkbar-spacer" aria-hidden />
            <MockBtn kind="primary" sm icon="check" disabled={bulkPending} onClick={() => void bulkBrief()}>
              {bulkPending ? 'Wird abgehakt…' : 'Brief verschickt'}
            </MockBtn>
          </div>
          <MockBtn kind="ghost" sm className="qa-btn bulkbar-clear" icon="x" onClick={() => setSelected({})} title="Auswahl aufheben" />
        </div>
      ) : null}

      {isMobile ? (
        <div className="akq-karten">
          {anzeige.length === 0 ? (
            <MockEmpty icon="building" title="Keine Treffer" hint="Filter anpassen oder zurücksetzen" />
          ) : (
            anzeige.map((z) => (
              <div
                key={z.id}
                role="button"
                tabIndex={0}
                className="akq-karte"
                onClick={() => setDetailId(z.id)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') setDetailId(z.id)
                }}
              >
                <div className="akq-karte-kopf">
                  <div className="akq-karte-name">
                    <strong>{z.firma}</strong>
                    <span>
                      {[z.plz, z.ort].filter(Boolean).join(' ')}
                      {z.groesse ? ` · ${GROESSE_LABEL[z.groesse]}` : ''}
                    </span>
                  </div>
                  <span className={cn('akq-stand', `akq-stand--${z.stand}`)}>{STAND_LABEL[z.stand]}</span>
                </div>
                <div className="akq-schritte">{schrittZellen(z)}</div>
                {z.wiedervorlage ? <div className="akq-karte-wv">Wiedervorlage {formatDatum(z.wiedervorlage)}</div> : null}
              </div>
            ))
          )}
          <ListInfiniteSentinel hasMore={hasMore} onLoadMore={loadMore} shown={visibleCount} total={total} unit="Verwaltungen" />
        </div>
      ) : (
        <>
          <div className="listcard listcard--cols vg-selectmode akq-tabelle">
            <div className="list-row head">
              <ListRowCheck checked={alleGewaehlt} onToggle={toggleAlle} title={alleGewaehlt ? 'Auswahl aufheben' : 'Alle Treffer auswählen'} />
              <MockSortHead col="firma" sortCol={sortCol} sortDir={sortDir} onSort={(c) => toggleSort(c as SortCol)}>
                Verwaltung
              </MockSortHead>
              <MockSortHead col="ort" sortCol={sortCol} sortDir={sortDir} onSort={(c) => toggleSort(c as SortCol)}>
                Ort
              </MockSortHead>
              <div className="akq-th">Kontakt</div>
              <div className="akq-th">Schritte</div>
              <MockSortHead col="stand" sortCol={sortCol} sortDir={sortDir} onSort={(c) => toggleSort(c as SortCol)}>
                Stand
              </MockSortHead>
              <MockSortHead col="wiedervorlage" sortCol={sortCol} sortDir={sortDir} onSort={(c) => toggleSort(c as SortCol)}>
                Wiedervorlage
              </MockSortHead>
            </div>
            {anzeige.length === 0 ? (
              <MockEmpty icon="building" title="Keine Treffer" hint="Filter anpassen oder zurücksetzen" />
            ) : (
              anzeige.map((z) => (
                <div
                  key={z.id}
                  role="button"
                  tabIndex={0}
                  className={cn('list-row', selected[z.id] && 'sel')}
                  onClick={() => setDetailId(z.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') setDetailId(z.id)
                  }}
                >
                  <ListRowCheck checked={Boolean(selected[z.id])} onToggle={() => setSelected((s) => ({ ...s, [z.id]: !s[z.id] }))} />
                  <div className="akq-zelle-name">
                    <strong title={z.firma}>{z.firma}</strong>
                    <span>
                      {TYP_LABEL[z.typ ?? 'unklar']}
                      {z.groesse ? ` · ${GROESSE_LABEL[z.groesse]}${z.groesse_geschaetzt ? ' (geschätzt)' : ''}` : ''}
                    </span>
                  </div>
                  <div className="akq-zelle-meta">{[z.plz, z.ort].filter(Boolean).join(' ') || '—'}</div>
                  <div className="akq-zelle-kontakt">
                    <span>{z.telefon || '—'}</span>
                    <span className={z.email ? undefined : 'akq-leer'}>{z.email || 'keine E-Mail'}</span>
                  </div>
                  <div className="akq-schritte">{schrittZellen(z)}</div>
                  <div>
                    <span className={cn('akq-stand', `akq-stand--${z.stand}`)}>{STAND_LABEL[z.stand]}</span>
                  </div>
                  <div className="akq-zelle-meta">{z.wiedervorlage ? formatDatum(z.wiedervorlage) : '—'}</div>
                </div>
              ))
            )}
          </div>
          <MockPager pageIndex={pageIndex} totalPages={totalPages} total={total} pageSize={pageSize} unit="Verwaltungen" onPageChange={(p) => setPageIndex(p - 1)} />
        </>
      )}

      <MockPopover open={pop != null} onClose={() => setPop(null)} anchorRef={popAnker} align="left" width={260}>
        {pop
          ? (() => {
              const g = FILTER_GRUPPEN.find((x) => x.key === pop)!
              const gewaehlt = filter[g.key] as string[]
              return (
                <MockPopoverMenu
                  iconFn={(n) => <MockIcon n={n} ctx="row" size={14} aria-hidden />}
                  items={[
                    ...g.optionen.map(([wert, label]) => ({
                      icon: gewaehlt.includes(wert) ? 'check' : undefined,
                      label,
                      hint: String(optionAnzahl(g.key, wert, filter)),
                      onClick: () => popUmschalten(g.key, wert),
                    })),
                    ...(gewaehlt.length
                      ? (['sep', { label: 'Auswahl aufheben', onClick: () => setFilter((f) => ({ ...f, [g.key]: [] })) }] as MockPopoverItem[])
                      : []),
                  ]}
                />
              )
            })()
          : null}
      </MockPopover>

      <EditorSheet
        open={blatt != null}
        onClose={() => setBlatt(null)}
        title={blatt === 'alle' ? 'Filter' : (FILTER_GRUPPEN.find((g) => g.key === blatt)?.label ?? 'Filter')}
        subtitle="Mehrere Werte in einer Gruppe: einer davon reicht"
        dirty={false}
        secondary={{
          label: 'Zurücksetzen',
          kind: 'ghost',
          onClick: () =>
            setEntwurf((f) =>
              blatt === 'alle' || !blatt ? LEERER_FILTER : { ...f, [blatt]: [] }
            ),
        }}
        primary={{
          label: `Anwenden (${entwurfTreffer})`,
          onClick: () => {
            setFilter(entwurf)
            setBlatt(null)
          },
        }}
      >
        <div className="akq-filterblatt">
          {gruppenFuerBlatt.map((g) => (
            <section key={g.key}>
              {blatt === 'alle' ? <div className="form-section-h">{g.label}</div> : null}
              <div className="chiprow">
                {g.optionen.map(([wert, label]) => (
                  <MockChip
                    key={wert}
                    active={(entwurf[g.key] as string[]).includes(wert)}
                    count={optionAnzahl(g.key, wert)}
                    onClick={() => umschalten(g.key, wert)}
                  >
                    {label}
                  </MockChip>
                ))}
              </div>
            </section>
          ))}
        </div>
      </EditorSheet>

      <AkquiseDetailSheet
        zeile={detail}
        onClose={() => setDetailId(null)}
        onChange={(z) => ersetze([z])}
        onMail={(id) => setMailId(id)}
        onAnruf={(id) => setAnrufId(id)}
        position={detailIndex >= 0 ? `${detailIndex + 1} von ${gefiltert.length}` : null}
        onVorher={detailIndex > 0 ? () => setDetailId(gefiltert[detailIndex - 1]!.id) : undefined}
        onNaechste={detailIndex >= 0 && detailIndex < gefiltert.length - 1 ? () => setDetailId(gefiltert[detailIndex + 1]!.id) : undefined}
        onBriefUmschalten={(z) => void briefUmschalten(z)}
      />
      <AkquiseAnrufSheet zeile={anrufZeile} onClose={() => setAnrufId(null)} onSaved={(z) => ersetze([z])} />
      <AkquiseMailSheet zeile={mailZeile} onClose={() => setMailId(null)} onSaved={(z) => ersetze([z])} />
    </div>
  )
}
