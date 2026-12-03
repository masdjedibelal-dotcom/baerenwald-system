'use client'
import { EMPTY } from '@/lib/crm-labels'
import { C } from '@/lib/tokens/colors'

import { ListBulkBar,MockBadge,MockBtn,MockChip,MockEmpty,MockIcon,MockInput,MockPager,MockSortHead } from '@/components/mock-ui'
import { MockEntityRowMenu,MockListbarChrome } from '@/components/mock-ui/MockEntityRowMenu'
import { afterServerActionRefresh } from '@/lib/crm-client-refresh'
import { EditorSheet } from '@/components/surfaces/EditorSheet'
import { ConfirmPopup } from '@/components/ui/ConfirmPopup'

import { useRouter,useSearchParams } from 'next/navigation'
import { useCallback,useEffect,useMemo,useRef,useState,type PointerEvent as ReactPointerEvent } from 'react'
import { istTeo } from '@/lib/marke'
import { buildListReturnUrl } from '@/lib/list-return-url'
import { ListInfiniteSentinel } from '@/components/layout/mock'
import { useExport,type ExportField } from '@/hooks/useExport'
import { useListPage } from '@/hooks/useListPage'
import { runMockListExport } from '@/lib/mock-list-export'
import { filterVorgaengeByPartnerName } from '@/lib/vorgang/filter-vorgaenge-by-partner-name'
import {
  groupVorgaengeByKorrekturKette,
  korrekturKetteListenStatus,
} from '@/lib/vorgang/korrektur-kette-groups'
import {
  runDeleteStandaloneRechnung,
  runDeleteVorgang,
  runDuplicateAnfrage,
  runDuplicateAngebot,
  runDuplicateAuftrag,
  runDuplicateRechnung,
} from '@/lib/list-actions'
import { bulkDeleteVorgaenge } from '@/app/(dashboard)/vorgaenge/actions'
import { fachbegriff } from '@/lib/crm/fachbegriffe'
import { toast } from '@/components/ui/app-toast'
import { ListRowCheck } from '@/components/ui/ListRowCheck'
import { PullToRefresh } from '@/components/ui/PullToRefresh'
import { MobileListFilterSheet } from '@/components/ui/MobileListFilterSheet'
import { SwipeRow } from '@/components/ui/SwipeRow'
import { useIsMobile } from '@/hooks/useIsMobile'
import { DateInput } from '@/components/ui/DateInput'
import { FilterRangeRow } from '@/components/ui/FilterRangeRow'
import { useResizableColumns,type ResizableColDef } from '@/hooks/useResizableColumns'
import type { EntityMenuItem } from '@/lib/entity-menu'
import { PHASE_LABELS } from '@/lib/vorgang/vorgang-labels'
import type { VorgangListeRow,VorgangPhase } from '@/lib/vorgang/types'
import type { VorgaengeListePagination } from '@/lib/vorgang/load-vorgaenge-liste'
import {
  berechneVorgaengeListenSumme,
  parseVorgangWertLabelEuro,
} from '@/lib/vorgang/vorgaenge-liste-summe'
import { rechnungStatusDisplay } from '@/lib/status/status-display'
import { isVorgangErledigt,vorgangStatusKind } from '@/lib/vorgang/vorgang-offen'
import {
  resolveRechnungKorrekturUi,
} from '@/lib/rechnungen/rechnung-korrektur'
import { cn,formatDatum } from '@/lib/utils'
import {
  hwRechnungStatusLabel,
  type HwEingangsrechnungListeRow,
  type HwRechnungStatus,
} from '@/lib/rechnungen/load-hw-eingangsrechnungen'
import { formatEuro } from '@/lib/format/geld-datum'
import { TOAST } from '@/lib/copy'

/** Spec §3/§14: Alle · Anfrage · Angebot · Auftrag · Rechnung · Wartung & Pflege */
const VORGANG_FILTERS = ['alle', 'anfrage', 'angebot', 'auftrag', 'rechnung', 'bestand'] as const

const DATA_COL_IDS = ['kunde', 'titel', 'phase', 'wert', 'datum', 'zust', 'status'] as const
type DataColId = (typeof DATA_COL_IDS)[number]

/** Daten-Spalten — fr-Gewichte (Hook), Kunde/Titel breiter; feste Spalten in px. */
const VORGAENGE_DATA_COLS: ResizableColDef[] = [
  { id: 'kunde', defaultWidth: 22, minWidth: 10, maxWidth: 40 },
  { id: 'titel', defaultWidth: 45, minWidth: 16, maxWidth: 64 },
  { id: 'phase', defaultWidth: 9, minWidth: 6, maxWidth: 14 },
  { id: 'wert', defaultWidth: 8, minWidth: 5, maxWidth: 12 },
  { id: 'datum', defaultWidth: 12, minWidth: 8, maxWidth: 16 },
  { id: 'zust', defaultWidth: 10, minWidth: 7, maxWidth: 16 },
  { id: 'status', defaultWidth: 11, minWidth: 8, maxWidth: 16 },
]

function phaseChipLabel(p: (typeof VORGANG_FILTERS)[number]): string {
  if (p === 'alle') return 'Alle'
  if (p === 'bestand') return 'Wartung & Pflege'
  return PHASE_META[p as VorgangPhase].label
}

/** Empty-Hint außerhalb JSX, damit TS `filter` nicht über `showLifecycleToggle` einengt. */
function vorgaengeEmptyHint(opts: {
  showLifecycleToggle: boolean
  lifecycle: 'offen' | 'erledigt'
  filter: (typeof VORGANG_FILTERS)[number]
}): string {
  const { showLifecycleToggle, lifecycle, filter: phase } = opts
  if (!showLifecycleToggle) {
    if (phase === 'auftrag') {
      return 'Kein Vorgang in Phase Auftrag — nach Rechnungsstellung liegt der Vorgang unter Filter Rechnung.'
    }
    if (phase === 'rechnung') return EMPTY.rechnungenFilter
    return 'Filter zurücksetzen oder anderen Phasen-Chip wählen.'
  }
  if (lifecycle === 'erledigt') return 'Filter zurücksetzen oder zu „Offen“ wechseln'
  if (phase === 'auftrag') {
    return 'Kein Vorgang in Phase Auftrag — nach Rechnungsstellung liegt der Vorgang unter Filter Rechnung.'
  }
  if (phase === 'rechnung') {
    return EMPTY.rechnungenOffen
  }
  return 'Auftrag entsteht aus Angebot oder Notfall — starte mit einer Anfrage.'
}

const VORGAENGE_CHECK_COL: ResizableColDef = {
  id: 'check',
  defaultWidth: 36,
  minWidth: 36,
  maxWidth: 36,
  fixed: true,
}

const VORGAENGE_MENU_COL: ResizableColDef = {
  id: 'menu',
  defaultWidth: 40,
  minWidth: 40,
  maxWidth: 40,
  fixed: true,
}

const PHASE_META: Record<
  VorgangPhase,
  { label: string; icon: string }
> = {
  anfrage: { label: 'Anfrage', icon: 'inbox' },
  angebot: { label: 'Angebot', icon: 'file-invoice' },
  auftrag: { label: 'Auftrag', icon: 'briefcase' },
  rechnung: { label: 'Rechnung', icon: 'receipt' },
}

const EXPORT_FIELDS: ExportField[] = [
  { key: 'kunde', label: 'Kunde' },
  { key: 'titel', label: 'Vorgang' },
  { key: 'phase', label: 'Phase' },
  { key: 'unterstatus', label: 'Status' },
  { key: 'wert', label: 'Wert' },
  { key: 'kanal', label: 'Kanal' },
  { key: 'updated_at', label: 'Aktualisiert' },
]

type SortCol = 'kunde' | 'titel' | 'phase' | 'wert' | 'datum' | 'zust' | 'status'

const statusKind = vorgangStatusKind

function statusLabel(row: VorgangListeRow): string {
  // Rechnung: Text aus derselben Quelle wie Farbe und Detail (z. B. „Überfällig“ statt „Gesendet“).
  if (row.phase === 'rechnung' && row.belegTyp !== 'gutschrift' && String(row.unterstatus).toLowerCase() !== 'ausstehend') {
    return rechnungStatusDisplay(row.unterstatus, {
      ueberfaellig: row.ueberfaellig,
      eingehend: row.rechnungRichtung === 'eingehend',
      korrektur_von: row.korrektur_von,
      korrektur_art: row.korrektur_art,
    }).label
  }
  const ui = resolveRechnungKorrekturUi({
    status: row.unterstatus,
    korrektur_von: row.korrektur_von,
    korrektur_art: row.korrektur_art,
  })
  if (ui.filterKey === 'korrektur_entwurf') return 'Entwurf'
  if (ui.filterKey === 'korrektur_versendet') return 'Gesendet'
  return row.unterstatusLabel
}

/** Status-Filter = sichtbares Wort (eine Quelle: statusLabel) — gleiche Wörter werden ein Filter. */
function rowMatchesStatusFilter(row: VorgangListeRow, selected: string[]): boolean {
  if (!selected.length) return true
  return selected.includes(statusLabel(row))
}

function dateKey(row: VorgangListeRow): string {
  return row.updatedAt.replace(/\D/g, '')
}

function istErledigt(row: VorgangListeRow): boolean {
  return ['bezahlt', 'storniert', 'abgeschlossen', 'abgelehnt', 'ersetzt', 'abgebrochen'].includes(row.unterstatus.toLowerCase())
}

/** Fälliges Datum überschritten und Vorgang noch nicht erledigt → rot. */
function istUeberfaellig(row: VorgangListeRow): boolean {
  if (!row.faelligAm) return false
  const u = row.unterstatus.toLowerCase()
  if (['bezahlt', 'storniert', 'abgeschlossen', 'angenommen', 'abgelehnt', 'ersetzt', 'abgebrochen', 'entwurf'].includes(u)) return false
  return row.faelligAm.slice(0, 10) < new Date().toISOString().slice(0, 10)
}

/** Parse Anzeige „1.234 €“ / „207 – 813 €“ → Euro-Zahl für Wert-Filter/Sort. */
function wertEuro(row: VorgangListeRow): number | null {
  return parseVorgangWertLabelEuro(row.wertLabel)
}

function toExportRow(row: VorgangListeRow): Record<string, unknown> {
  return {
    kunde: row.kundeName ?? '',
    titel: row.titel,
    phase: PHASE_LABELS[row.phase],
    unterstatus: row.unterstatusLabel,
    wert: row.wertLabel ?? '',
    kanal: row.kanalMeta ?? '',
    updated_at: row.updatedAt,
  }
}

function isVorgangFilter(value: string | null): value is (typeof VORGANG_FILTERS)[number] {
  return value != null && (VORGANG_FILTERS as readonly string[]).includes(value)
}

export function VorgaengeListeClient({
  rows,
  hwEingangsrechnungen = [],
  embedded = false,
  restrictPartnerName,
  restrictHandwerkerId,
  restrictKundeId,
  restrictLeadIds,
  serverPagination = null,
  team = [],
  ichId = null,
}: {
  rows: VorgangListeRow[]
  /** Partner-Eingangsrechnungen (angebot_handwerker mit PDF) */
  hwEingangsrechnungen?: HwEingangsrechnungListeRow[]
  embedded?: boolean
  restrictPartnerName?: string
  /** Nur Vorgänge, in denen dieser Handwerker vorkommt (Mock `restrictHandwerker`). */
  restrictHandwerkerId?: string
  /** Nur Vorgänge dieses Kunden (Mock `restrictKunde`). */
  restrictKundeId?: string
  /** Alternative: auf Lead-IDs einschränken (z. B. Melder + Auftraggeber). */
  restrictLeadIds?: string[]
  /** P3-3: echte DB-Seiten über crm_vorgaenge_lead_page (?seite=) */
  serverPagination?: VorgaengeListePagination | null
  /** Servus TEO: Teammitglieder für die Spalte „Zuständig“ (leer = Spalte aus). */
  team?: { id: string; name: string }[]
  /** Servus TEO: eigene User-ID für den Filter „Meine“ */
  ichId?: string | null
}) {
  const router = useRouter()
  const searchParams = useSearchParams()
  const { exportToCSV } = useExport()

  const [localRows, setLocalRows] = useState(rows)
  useEffect(() => {
    setLocalRows(rows)
  }, [rows])

  // Servus TEO: Spalte „Zuständig“ nur zur Anzeige — geändert wird im Detailkopf
  const teamName = useCallback(
    (id: string | null | undefined) => (id ? team.find((m) => m.id === id)?.name ?? null : null),
    [team]
  )

  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<(typeof VORGANG_FILTERS)[number]>('alle')
  const [filterOpen, setFilterOpen] = useState(false)
  const [statusFilter, setStatusFilter] = useState<string[]>([])
  /** Servus TEO: Zuständig — alle / meine / ohne Zuständigen */
  const [zustFilter, setZustFilter] = useState<'alle' | 'meine' | 'ohne'>('alle')
  const [fKunde, setFKunde] = useState('')
  const [fTitel, setFTitel] = useState('')
  const [fWertVon, setFWertVon] = useState('')
  const [fWertBis, setFWertBis] = useState('')
  const [fDatumVon, setFDatumVon] = useState('')
  const [fDatumBis, setFDatumBis] = useState('')
  const [lifecycle, setLifecycle] = useState<'offen' | 'erledigt'>('offen')
  const [rechnungRichtung, setRechnungRichtung] = useState<'ausgehend' | 'eingehend'>('ausgehend')
  const [bulkDeleteOpen, setBulkDeleteOpen] = useState(false)
  const [bulkDeletePending, setBulkDeletePending] = useState(false)
  const [oeffnetKey, setOeffnetKey] = useState<string | null>(null)
  const [selected, setSelected] = useState<Record<string, boolean>>({})
  /** Aufgeklappte Korrektur-Ketten entfallen — eine Card pro Vorgang. */
  // Beim Kunden eingebettet ist die Kunden-Spalte doppelt.
  // Wie Wowflow: Vorgangstitel vorne, Kunde · Adresse darunter — keine eigene Kunden-Spalte mehr
  // Phase-Spalte nur unter „Alle“ — im Phasen-Tab steht überall dieselbe Phase
  const zeigePhaseSpalte = filter === 'alle'
  const visibleCols: Record<DataColId, boolean> = useMemo(
    () => ({
      kunde: false,
      titel: true,
      phase: zeigePhaseSpalte,
      wert: true,
      datum: true,
      zust: team.length > 0,
      status: true,
    }),
    [zeigePhaseSpalte, team.length]
  )
  const [flashKeys, ] = useState<Record<string, boolean>>({})
  // Standard: wie geladen (zuletzt bearbeitet zuerst); „Fällig“ sortiert auf Klick
  const [sortCol, setSortCol] = useState<SortCol | null>(null)
  const [sortDir, setSortDir] = useState<1 | -1>(-1)
  const colDefs = useMemo(() => {
    const data = VORGAENGE_DATA_COLS.filter((c) => visibleCols[c.id as DataColId])
    return [VORGAENGE_CHECK_COL, ...data, VORGAENGE_MENU_COL]
  }, [visibleCols])
  const { gridTemplateColumns, startResize } = useResizableColumns(
    `crm.cols.vorgaenge.v9.${DATA_COL_IDS.filter((id) => visibleCols[id]).join('-')}`,
    colDefs
  )
  const colIndex = useCallback((id: string) => colDefs.findIndex((c) => c.id === id), [colDefs])
  const startColResize = useCallback(
    (id: string, e: ReactPointerEvent) => {
      const i = colIndex(id)
      if (i < 0) return
      startResize(i, e)
    },
    [colIndex, startResize]
  )

  useEffect(() => {
    setSelected({})
  }, [lifecycle])

  /** F-178: Selektion bei Suche/Filter/Phase leeren — keine unsichtbaren Häkchen. */
  useEffect(() => {
    setSelected({})
  }, [query, filter, statusFilter, fKunde, fTitel, fWertVon, fWertBis, fDatumVon, fDatumBis, rechnungRichtung])

  const syncPhaseToUrl = useCallback(
    (
      phase: (typeof VORGANG_FILTERS)[number],
      nextLifecycle?: 'offen' | 'erledigt',
      nextRichtung?: 'ausgehend' | 'eingehend'
    ) => {
      const params = new URLSearchParams(searchParams.toString())
      params.delete('phase')
      if (phase === 'alle') {
        params.delete('tab')
      } else {
        params.set('tab', phase)
      }
      const lc = nextLifecycle ?? lifecycle
      if (lc === 'offen') {
        params.delete('lifecycle')
      } else {
        params.set('lifecycle', lc)
      }
      const richtung = nextRichtung ?? (phase === 'rechnung' ? rechnungRichtung : 'ausgehend')
      if (phase === 'rechnung' && richtung === 'eingehend') {
        params.set('richtung', 'eingehend')
      } else {
        params.delete('richtung')
      }
      const qs = params.toString()
      router.replace(qs ? `/vorgaenge?${qs}` : '/vorgaenge', { scroll: false })
    },
    [router, searchParams, lifecycle, rechnungRichtung]
  )

  const setPhaseFilter = useCallback(
    (phase: (typeof VORGANG_FILTERS)[number]) => {
      setFilter(phase)
      setStatusFilter([])
      if (phase !== 'rechnung') setRechnungRichtung('ausgehend')
      // Offen/Erledigt gilt in jeder Phase (außer Bestand)
      const keepsLifecycle = phase !== 'bestand'
      const nextLc = keepsLifecycle ? lifecycle : 'offen'
      if (!keepsLifecycle) setLifecycle('offen')
      if (!embedded) {
        syncPhaseToUrl(
          phase,
          nextLc,
          phase === 'rechnung' ? rechnungRichtung : 'ausgehend'
        )
      }
    },
    [embedded, syncPhaseToUrl, rechnungRichtung, lifecycle]
  )

  const setLifecycleFilter = useCallback(
    (next: 'offen' | 'erledigt') => {
      setLifecycle(next)
      if (!embedded) syncPhaseToUrl(filter, next)
    },
    [embedded, syncPhaseToUrl, filter]
  )

  useEffect(() => {
    if (embedded) return
    const tab = searchParams.get('tab') ?? searchParams.get('phase')
    const phase: (typeof VORGANG_FILTERS)[number] = isVorgangFilter(tab) ? tab : 'alle'
    setFilter(phase)
    const r = searchParams.get('richtung')
    void r
    setRechnungRichtung('ausgehend')
    const lc = searchParams.get('lifecycle')
    // Offen/Erledigt in jeder Phase (außer Bestand)
    if (phase !== 'bestand') {
      if (lc === 'erledigt' || lc === 'offen') setLifecycle(lc)
      else setLifecycle('offen')
    } else {
      setLifecycle('offen')
    }
    // N6 / Bugfix: /vorgaenge?q= aus URL lesen
    const qParam = searchParams.get('q')
    if (qParam !== null) setQuery(qParam)
  }, [embedded, searchParams])

  // Servus TEO: Liste merkt sich Phase, Offen/Erledigt und Sortierung (pro Browser)
  const ANSICHT_KEY = 'crm.vorgaenge.ansicht.v1'
  const ansichtGeladen = useRef(false)
  useEffect(() => {
    if (!istTeo || embedded || ansichtGeladen.current) return
    ansichtGeladen.current = true
    let gespeichert: { tab?: string; lifecycle?: string; sortCol?: SortCol | null; sortDir?: 1 | -1 } | null = null
    try {
      gespeichert = JSON.parse(window.localStorage.getItem(ANSICHT_KEY) ?? 'null')
    } catch {
      gespeichert = null
    }
    if (!gespeichert) return
    if (gespeichert.sortCol !== undefined) setSortCol(gespeichert.sortCol ?? null)
    if (gespeichert.sortDir === 1 || gespeichert.sortDir === -1) setSortDir(gespeichert.sortDir)
    const hatUrlFilter = ['tab', 'phase', 'lifecycle', 'q'].some((k) => searchParams.get(k) !== null)
    const tab = isVorgangFilter(gespeichert.tab ?? null) ? gespeichert.tab : 'alle'
    const lc = gespeichert.lifecycle === 'erledigt' ? 'erledigt' : 'offen'
    if (!hatUrlFilter && (tab !== 'alle' || lc !== 'offen')) {
      const params = new URLSearchParams()
      if (tab !== 'alle') params.set('tab', String(tab))
      if (lc !== 'offen') params.set('lifecycle', lc)
      router.replace(`/vorgaenge?${params.toString()}`, { scroll: false })
    }
  }, [embedded, router, searchParams])
  useEffect(() => {
    if (!istTeo || embedded || !ansichtGeladen.current) return
    try {
      window.localStorage.setItem(ANSICHT_KEY, JSON.stringify({ tab: filter, lifecycle, sortCol, sortDir }))
    } catch {
      /* privater Modus o. Ä. — Liste funktioniert auch ohne */
    }
  }, [embedded, filter, lifecycle, sortCol, sortDir])

  const rowKey = (row: VorgangListeRow) => `${row.phase}:${row.entityId}`

  const resetFilters = () => {
    setPhaseFilter('alle')
    setStatusFilter([])
    setZustFilter('alle')
    setQuery('')
    setFKunde('')
    setFTitel('')
    setFWertVon('')
    setFWertBis('')
    setFDatumVon('')
    setFDatumBis('')
  }

  const activeFilterCount =
    (filter !== 'alle' ? 1 : 0) +
    statusFilter.length +
    (query ? 1 : 0) +
    (fKunde ? 1 : 0) +
    (fTitel ? 1 : 0) +
    (fWertVon ? 1 : 0) +
    (fWertBis ? 1 : 0) +
    (fDatumVon ? 1 : 0) +
    (fDatumBis ? 1 : 0)

  const baseRows = useMemo(() => {
    let next = localRows
    if (restrictPartnerName?.trim()) {
      next = filterVorgaengeByPartnerName(next, restrictPartnerName)
    }
    const hwId = restrictHandwerkerId?.trim()
    if (hwId) {
      next = next.filter((r) => (r.handwerkerIds ?? []).includes(hwId))
    }
    const leadIds =
      restrictLeadIds && restrictLeadIds.length > 0 ? new Set(restrictLeadIds) : null
    const kundeId = restrictKundeId?.trim() || null
    if (leadIds || kundeId) {
      next = next.filter(
        (r) => (kundeId != null && r.kundeId === kundeId) || (leadIds != null && leadIds.has(r.leadId))
      )
    }

    // Fallback: Partner-PDFs ohne Rechnungs-Vorgang als klickbare Eingehend-Zeilen
    const knownAh = new Set(
      next
        .filter((r) => r.rechnungRichtung === 'eingehend')
        .map((r) => r.angebotHandwerkerId?.trim() || '')
        .filter(Boolean)
    )
    const orphans: VorgangListeRow[] = []
    for (const hw of hwEingangsrechnungen) {
      const ahId = hw.zuweisungId?.trim()
      if (!ahId || knownAh.has(ahId)) continue
      const st: HwRechnungStatus = hw.status
      const unter =
        st === 'bezahlt' ? 'bezahlt' : st === 'abgelehnt' ? 'storniert' : 'gesendet'
      orphans.push({
        phase: 'rechnung',
        unterstatus: unter,
        unterstatusLabel: hwRechnungStatusLabel(st),
        needsAction: st === 'eingereicht',
        actor: st === 'eingereicht' ? 'bw' : null,
        badges: {},
        ueberfaellig: false,
        kanalMeta: 'Eingehend · Partner',
        titel: hw.auftragTitel?.trim()
          ? `Eingangsrechnung · ${hw.auftragTitel.trim()}`
          : `Eingangsrechnung · ${hw.handwerkerName}`,
        entityId: ahId,
        entityType: 'rechnung',
        updatedAt: hw.eingereichtAt || new Date().toISOString(),
        leadId: '',
        kundeId: null,
        kundeName: hw.handwerkerName,
        wertLabel:
          hw.betragBrutto == null
            ? null
            : `${formatEuro(hw.betragBrutto)}`,
        listenSummeEuro:
          hw.betragBrutto == null ? null : Math.round(hw.betragBrutto),
        listeSummeZaehlen: true,
        detailHref: `/vorgaenge?tab=rechnung&richtung=eingehend&hw=${encodeURIComponent(ahId)}`,
        handwerkerIds: hw.handwerkerId ? [hw.handwerkerId] : [],
        ist_wiederkehrend: false,
        wiederkehr_turnus: null,
        standalone: true,
        ersetzt_durch: null,
        rechnungRichtung: 'eingehend',
        angebotHandwerkerId: ahId,
      })
    }
    if (orphans.length) next = [...next, ...orphans]

    return next
  }, [
    localRows,
    restrictPartnerName,
    restrictHandwerkerId,
    restrictKundeId,
    restrictLeadIds,
    hwEingangsrechnungen,
  ])

  const lifecycleCounts = useMemo(() => {
    const scope =
      filter === 'rechnung'
        ? baseRows.filter((v) => {
            if (v.phase !== 'rechnung') return false
            const r = v.rechnungRichtung ?? 'ausgehend'
            return rechnungRichtung === 'eingehend'
              ? r === 'eingehend'
              : r !== 'eingehend'
          })
        : baseRows.filter(
            (v) =>
              (v.rechnungRichtung ?? 'ausgehend') !== 'eingehend' &&
              (filter === 'alle' || filter === 'bestand' || v.phase === filter)
          )
    let offen = 0
    let erledigt = 0
    for (const v of scope) {
      if (isVorgangErledigt(v)) erledigt += 1
      else offen += 1
    }
    return { offen, erledigt }
  }, [baseRows, filter, rechnungRichtung])

  const showHwEingang = filter === 'rechnung' && rechnungRichtung === 'eingehend'
  /** Offen/Erledigt-Toggle in jeder Phase. */
  // Eingebettet (Kunde, Partner, Objekt): einfach alle Vorgänge, ohne Phasen-Chips und Offen/Erledigt.
  const showLifecycleToggle = !embedded && filter !== 'bestand'
  const effectiveLifecycleCounts = lifecycleCounts

  /** Offen/Erledigt-Filter in jeder Phase; Bestand nur Offen. */
  const lifecycleRows = useMemo(() => {
    if (embedded) return baseRows
    let next = baseRows
    if (filter === 'rechnung') {
      next = next.filter((v) => {
        if (v.phase !== 'rechnung') return false
        const r = v.rechnungRichtung ?? 'ausgehend'
        return rechnungRichtung === 'eingehend' ? r === 'eingehend' : r !== 'eingehend'
      })
    } else if (filter === 'bestand') {
      return next.filter((v) => !isVorgangErledigt(v))
    } else {
      next = next.filter((v) => (v.rechnungRichtung ?? 'ausgehend') !== 'eingehend')
    }
    return next.filter((v) =>
      lifecycle === 'erledigt' ? isVorgangErledigt(v) : !isVorgangErledigt(v)
    )
  }, [baseRows, lifecycle, filter, rechnungRichtung, embedded])

  const statusOptions = useMemo(() => {
    // Optionen aus den tatsächlich sichtbaren Status-Wörtern der aktuellen Ansicht
    const labels = new Set<string>()
    for (const v of lifecycleRows) {
      if (filter === 'bestand' && !v.ist_wiederkehrend) continue
      if (filter !== 'alle' && filter !== 'bestand' && v.phase !== filter) continue
      labels.add(statusLabel(v))
    }
    return Array.from(labels)
      .sort((a, b) => a.localeCompare(b, 'de'))
      .map((label) => ({ value: label, label }))
  }, [lifecycleRows, filter])

  const counts = useMemo(() => {
    // Phasen-Chips immer über alle Phasen zählen — nicht über den aktiven Phasen-Filter
    // (sonst sind bei „Rechnung“ Anfrage/Angebot/Auftrag fälschlich 0).
    const ausgehend = baseRows.filter(
      (v) => (v.rechnungRichtung ?? 'ausgehend') !== 'eingehend'
    )
    const offen = ausgehend.filter((v) => !isVorgangErledigt(v))
    const imLifecycle = ausgehend.filter((v) =>
      lifecycle === 'erledigt' ? isVorgangErledigt(v) : !isVorgangErledigt(v)
    )
    const c: Record<string, number> = {}
    for (const p of VORGANG_FILTERS) {
      if (p === 'alle') {
        c[p] = imLifecycle.length
      } else if (p === 'bestand') {
        // Bestand-Tab zeigt nur offene Wiederkehr-Vorgänge
        c[p] = offen.filter((v) => v.ist_wiederkehrend).length
      } else if (p === 'rechnung') {
        c[p] = imLifecycle.filter((v) => v.phase === 'rechnung').length
      } else {
        c[p] = imLifecycle.filter((v) => v.phase === p).length
      }
    }
    return c
  }, [baseRows, lifecycle])

  const filteredBase = useMemo(() => {
    return lifecycleRows.filter((v) => {
      if (filter === 'bestand') {
        if (!v.ist_wiederkehrend) return false
      } else if (filter !== 'alle' && v.phase !== filter) {
        return false
      }
      if (statusFilter.length && !rowMatchesStatusFilter(v, statusFilter)) return false
      if (zustFilter === 'meine' && (!ichId || v.zustaendigId !== ichId)) return false
      if (zustFilter === 'ohne' && v.zustaendigId) return false
      if (
        query &&
        !(v.titel + ' ' + (v.kundeName ?? '') + ' ' + v.entityId)
          .toLowerCase()
          .includes(query.toLowerCase())
      ) {
        return false
      }
      if (fKunde && !(v.kundeName ?? '').toLowerCase().includes(fKunde.toLowerCase())) return false
      if (fTitel && !v.titel.toLowerCase().includes(fTitel.toLowerCase())) return false
      const euro = wertEuro(v)
      if (fWertVon) {
        const min = Number(fWertVon)
        if (Number.isFinite(min) && (euro == null || euro < min)) return false
      }
      if (fWertBis) {
        const max = Number(fWertBis)
        if (Number.isFinite(max) && (euro == null || euro > max)) return false
      }
      if (fDatumVon && dateKey(v) < fDatumVon.replace(/-/g, '')) return false
      if (fDatumBis && dateKey(v) > fDatumBis.replace(/-/g, '')) return false
      return true
    })
  }, [
    lifecycleRows,
    filter,
    statusFilter,
    zustFilter,
    ichId,
    query,
    fKunde,
    fTitel,
    fWertVon,
    fWertBis,
    fDatumVon,
    fDatumBis,
  ])

  const toggleSort = (col: SortCol) => {
    setSortCol((c) => {
      if (c === col) {
        setSortDir((d) => (d === 1 ? -1 : 1))
        return col
      }
      setSortDir(1)
      return col
    })
  }

  const filtered = useMemo(() => {
    const sortKeys: Record<SortCol, (v: VorgangListeRow) => string | number> = {
      kunde: (v) => (v.kundeName ?? '').toLowerCase(),
      titel: (v) => v.titel.toLowerCase(),
      phase: (v) => PHASE_META[v.phase].label.toLowerCase(),
      wert: (v) => wertEuro(v) ?? -1,
      // Ohne Datum immer ans Ende, egal welche Richtung
      datum: (v) => v.faelligAm?.slice(0, 10) ?? (sortDir === 1 ? '9999' : '0000'),
      zust: (v) => teamName(v.zustaendigId) ?? (sortDir === 1 ? '\uffff' : ''),
      status: (v) => v.unterstatusLabel.toLowerCase(),
    }

    if (!sortCol) {
      // Zuletzt bearbeitet zuerst (wie bisher)
      return [...filteredBase].sort((a, b) => {
        const av = dateKey(a)
        const bv = dateKey(b)
        return av < bv ? 1 : av > bv ? -1 : 0
      })
    }
    const fn = sortKeys[sortCol]
    const dir = sortDir
    return [...filteredBase].sort((a, b) => {
      const av = fn(a)
      const bv = fn(b)
      if (av < bv) return -1 * dir
      if (av > bv) return 1 * dir
      return 0
    })
  }, [filteredBase, sortCol, sortDir, teamName])

  const selectedCount = Object.values(selected).filter(Boolean).length
  const toggleSel = (key: string) => setSelected((s) => ({ ...s, [key]: !s[key] }))

  const selectedRows = useMemo(
    () => filtered.filter((v) => selected[rowKey(v)]),
    [filtered, selected]
  )

  const bulkExport = useCallback(() => {
    runMockListExport(
      exportToCSV,
      selectedRows.map(toExportRow),
      EXPORT_FIELDS,
      'vorgaenge-auswahl'
    )
  }, [exportToCSV, selectedRows])

  const bulkDeleteTargets = useMemo(() => {
    const leadIds = Array.from(
      new Set(selectedRows.filter((v) => !v.standalone && v.leadId).map((v) => v.leadId))
    )
    const standaloneRechnungIds = selectedRows
      .filter((v) => v.standalone && v.phase === 'rechnung')
      .map((v) => v.entityId)
    return { leadIds, standaloneRechnungIds }
  }, [selectedRows])

  const runBulkDelete = useCallback(async () => {
    const { leadIds, standaloneRechnungIds } = bulkDeleteTargets
    if (!leadIds.length && !standaloneRechnungIds.length) return

    const leadIdSet = new Set(leadIds)
    const rechnungIdSet = new Set(standaloneRechnungIds)
    const removedKeys = new Set(selectedRows.map((v) => rowKey(v)))

    setBulkDeletePending(true)
    const total = leadIds.length + standaloneRechnungIds.length
    const loadingId = toast.loading(
      total === 1 ? 'Vorgang wird gelöscht…' : `${total} Vorgänge werden gelöscht…`
    )

    const r = await bulkDeleteVorgaenge({ leadIds, standaloneRechnungIds })

    setBulkDeletePending(false)
    setBulkDeleteOpen(false)

    if (!r.ok) {
      toast.dismiss(loadingId); toast.systemError(r)
      afterServerActionRefresh()
      return
    }

    if (r.failCount === 0) {
      const snapshot = selectedRows
      setLocalRows((prev) =>
        prev.filter(
          (row) =>
            !removedKeys.has(rowKey(row)) &&
            !(row.leadId && leadIdSet.has(row.leadId)) &&
            !(row.standalone && row.phase === 'rechnung' && rechnungIdSet.has(row.entityId))
        )
      )
      setSelected({})
      toast.success(
        r.okCount === 1 ? 'Vorgang gelöscht' : `${r.okCount} Vorgänge gelöscht`,
        {
          id: loadingId,
          action: {
            label: 'Rückgängig',
            onClick: () => {
              setLocalRows((prev) => {
                const keys = new Set(prev.map(rowKey))
                const restored = snapshot.filter((s) => !keys.has(rowKey(s)))
                return [...restored, ...prev]
              })
              toast.success(TOAST.loeschen_rueckgaengig_gemacht)
            },
          },
        }
      )
      afterServerActionRefresh()
      return
    }

    toast.error(`${r.okCount} gelöscht, ${r.failCount} fehlgeschlagen`, { id: loadingId })
    afterServerActionRefresh()
  }, [bulkDeleteTargets, router, selectedRows])

  const paginationResetKey = `${lifecycle}|${filter}|${statusFilter.join(',')}|${query}|${sortCol}|${sortDir}`
  const clientPageSize = serverPagination ? Math.max(filtered.length, 1) : 12
  const {
    pageItems,
    infiniteItems,
    hasMore,
    loadMore,
    visibleCount,
    pageIndex,
    totalPages,
    total,
    pageSize,
    setPageIndex,
  } = useListPage(filtered, clientPageSize, paginationResetKey)

  const serverPageIndex = serverPagination ? Math.max(0, serverPagination.page - 1) : pageIndex
  const serverTotalPages = serverPagination?.totalPages ?? totalPages
  const serverTotal = serverPagination?.totalLeads ?? total
  const serverPageSize = serverPagination?.pageSize ?? pageSize

  function goToServerPage(nextPage1Based: number) {
    if (!serverPagination) {
      setPageIndex(nextPage1Based - 1)
      return
    }
    const params = new URLSearchParams(searchParams.toString())
    if (nextPage1Based <= 1) params.delete('seite')
    else params.set('seite', String(nextPage1Based))
    const q = params.toString()
    router.push(q ? `/vorgaenge?${q}` : '/vorgaenge')
  }

  function openDetail(v: VorgangListeRow | string) {
    const listReturn = (() => {
      const params = new URLSearchParams(searchParams.toString())
      if (query.trim()) params.set('q', query.trim())
      else params.delete('q')
      const qs = params.toString()
      return qs ? `/vorgaenge?${qs}` : '/vorgaenge'
    })()
    if (typeof v === 'string') {
      const href = v.trim()
      if (!href) {
        toast.error(TOAST.kein_detail_link_vorhanden)
        return
      }
      router.push(buildListReturnUrl(listReturn, href))
      return
    }
    const href = v.detailHref?.trim()
    if (!href) {
      toast.error(TOAST.kein_detail_link_vorhanden)
      return
    }
    router.push(buildListReturnUrl(listReturn, href))
  }

  // N6: q in URL spiegeln (nicht localStorage)
  useEffect(() => {
    if (embedded) return
    const current = searchParams.get('q') ?? ''
    if (current === query) return
    const t = window.setTimeout(() => {
      const params = new URLSearchParams(searchParams.toString())
      if (query.trim()) params.set('q', query.trim())
      else params.delete('q')
      const qs = params.toString()
      router.replace(qs ? `/vorgaenge?${qs}` : '/vorgaenge', { scroll: false })
    }, 300)
    return () => window.clearTimeout(t)
  }, [query, embedded, router, searchParams])

  const isMobile = useIsMobile()
  const displayItems = isMobile ? infiniteItems : pageItems
  const displayGroups = useMemo(
    () => groupVorgaengeByKorrekturKette(displayItems).groups,
    [displayItems]
  )

  const allPageSelected =
    displayItems.length > 0 && displayItems.every((v) => selected[rowKey(v)])
  const allFilteredSelected =
    filtered.length > 0 && filtered.every((v) => selected[rowKey(v)])
  const showSelectAllFilteredLink =
    filtered.length > displayItems.length && !allFilteredSelected

  /** Header: nur sichtbare Zeilen der aktuellen Ansicht (Seite / Infinite-Chunk). */
  const toggleSelectVisible = () => {
    if (allPageSelected) {
      setSelected((prev) => {
        const n = { ...prev }
        for (const v of displayItems) delete n[rowKey(v)]
        return n
      })
      return
    }
    setSelected((prev) => {
      const n = { ...prev }
      for (const v of displayItems) n[rowKey(v)] = true
      return n
    })
  }

  const selectAllFiltered = () => {
    const n: Record<string, boolean> = {}
    filtered.forEach((v) => {
      n[rowKey(v)] = true
    })
    setSelected(n)
  }

  const filterResultCount = filtered.length

  const filterSecondary = {
    label: 'Zurücksetzen',
    onClick: resetFilters,
    kind: 'ghost' as const,
  }
  const filterPrimary = {
    label: `Anwenden (${filterResultCount})`,
    onClick: () => setFilterOpen(false),
  }

  const filterFooter = (
    <div className="sheet-footer-actions">
      <MockBtn kind="ghost" onClick={resetFilters}>
        Zurücksetzen
      </MockBtn>
      <MockBtn kind="primary" onClick={() => setFilterOpen(false)}>
        Anwenden ({filterResultCount})
      </MockBtn>
    </div>
  )

  const filterFields = (
    <>
      <div className="form-section-h">Suche</div>
      <div className="input" style={{ marginBottom: 16 }}>
        <MockIcon ctx="default" n="search" />
        <MockInput type="text" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={showHwEingang
              ? 'Partner, Auftrag, IBAN …'
              : 'Kunde, Vorgang, Ort, Nummer…'} autoFocus={!isMobile} />
      </div>
      <div className="form-grid" style={{ marginBottom: 16 }}>
        <label className="field">
          <span className="field-lbl">{showHwEingang ? 'Partner / Kunde' : 'Kunde'}</span>
          <MockInput className="txt" value={fKunde} onChange={(e) => setFKunde(e.target.value)} placeholder="Name enthält…" />
        </label>
        <label className="field">
          <span className="field-lbl">{showHwEingang ? 'Auftrag' : 'Vorgang'}</span>
          <MockInput className="txt" value={fTitel} onChange={(e) => setFTitel(e.target.value)} placeholder="Titel enthält…" />
        </label>
      </div>
      <div className="form-section-h">Phase</div>
      <div className="chiprow" style={{ marginBottom: 16 }}>
        {VORGANG_FILTERS.filter((p): boolean => p !== 'bestand').map((p) => (
          <MockChip
            key={p}
            active={filter === p}
            onClick={() => setPhaseFilter(p)}
            title={p === 'bestand' ? fachbegriff('bestand') : undefined}
            icon={
              p === 'bestand'
                ? 'refresh'
                : p !== 'alle'
                  ? PHASE_META[p as VorgangPhase].icon
                  : undefined
            }
          >
            {phaseChipLabel(p)}
          </MockChip>
        ))}
      </div>
      <div className="form-section-h">Status</div>
      <div className="chiprow" style={{ marginBottom: 16 }}>
        {statusOptions.map((s) => (
          <MockChip
            key={s.value}
            active={statusFilter.includes(s.value)}
            onClick={() =>
              setStatusFilter((f) =>
                f.includes(s.value) ? f.filter((x) => x !== s.value) : [...f, s.value]
              )
            }
          >
            {s.label}
          </MockChip>
        ))}
      </div>
      <FilterRangeRow
        title="Wert (€)"
        von={
          <MockInput className="txt" type="number" value={fWertVon} onChange={(e) => setFWertVon(e.target.value)} placeholder="0" inputMode="decimal" />
        }
        bis={
          <MockInput className="txt" type="number" value={fWertBis} onChange={(e) => setFWertBis(e.target.value)} placeholder="—" inputMode="decimal" />
        }
      />
      <FilterRangeRow
        title="Zeitraum"
        von={
          <DateInput
            size="sm"
            value={fDatumVon}
            onChange={(e) => setFDatumVon(e.target.value)}
          />
        }
        bis={
          <DateInput
            size="sm"
            value={fDatumBis}
            onChange={(e) => setFDatumBis(e.target.value)}
          />
        }
      />
    </>
  )

  const lifecycleToggle = (variant: 'stack' | 'compact') => (
    <div
      className={cn(
        'segment-toggle segment-toggle--listbar',
        variant === 'stack' ? 'segment-toggle--stack' : 'segment-toggle--compact'
      )}
      role="group"
      aria-label="Lebenszyklus"
    >
      <MockBtn className={cn(
          'segment-toggle-btn',
          lifecycle === 'offen' && 'segment-toggle-btn--active'
        )} type="button" onClick={() => setLifecycleFilter('offen')}>
        Offen{' '}
        <span className="segment-toggle-count">{effectiveLifecycleCounts.offen}</span>
      </MockBtn>
      <MockBtn className={cn(
          'segment-toggle-btn',
          lifecycle === 'erledigt' && 'segment-toggle-btn--active'
        )} type="button" onClick={() => setLifecycleFilter('erledigt')}>
        Erledigt{' '}
        <span className="segment-toggle-count">{effectiveLifecycleCounts.erledigt}</span>
      </MockBtn>
    </div>
  )

  return (
    <div>
      {oeffnetKey && istTeo ? <div className="teo-laedt-balken" aria-hidden /> : null}
      <div className="listbar">
        <div className="listbar-main">
          {embedded ? (
            <div className="listbar-chips" />
          ) : (
          <div className="listbar-chips" role="group" aria-label="Phase">
            {VORGANG_FILTERS.filter((p): boolean => p !== 'bestand').map((p) => (
              <MockChip
                key={p}
                active={filter === p}
                onClick={() => setPhaseFilter(p)}
                count={counts[p]}
                title={p === 'bestand' ? fachbegriff('bestand') : undefined}
                icon={
                  p === 'bestand'
                    ? 'refresh'
                    : p !== 'alle'
                      ? PHASE_META[p as VorgangPhase].icon
                      : undefined
                }
              >
                {phaseChipLabel(p)}
              </MockChip>
            ))}
            {/* Handy: „Erledigt“ als letzter Chip statt eigener Zeile */}
            {isMobile && showLifecycleToggle ? (
              <MockChip
                active={lifecycle === 'erledigt'}
                count={effectiveLifecycleCounts.erledigt}
                icon="check"
                onClick={() => setLifecycleFilter(lifecycle === 'erledigt' ? 'offen' : 'erledigt')}
              >
                Erledigt
              </MockChip>
            ) : null}
            {/* Rechnungseingang (Eingehend) entfällt — Partner-Rechnungen liegen in den Vorgangs-Dokumenten */}
            {team.length > 0 ? (
              <>
                <span className="listbar-chips-sep" aria-hidden />
                <MockChip active={zustFilter === 'meine'} onClick={() => setZustFilter(zustFilter === 'meine' ? 'alle' : 'meine')}>
                  Meine
                </MockChip>
                <MockChip active={zustFilter === 'ohne'} onClick={() => setZustFilter(zustFilter === 'ohne' ? 'alle' : 'ohne')}>
                  Ohne Zuständigen
                </MockChip>
              </>
            ) : null}
          </div>
          )}
          <MockListbarChrome
            title="Listen-Aktionen"
            activeHint={activeFilterCount}
            directOpen={() => setFilterOpen(true)}
            leading={showLifecycleToggle ? lifecycleToggle('compact') : undefined}
            items={[
              {
                icon: 'filter',
                label: 'Filter & Suchen',
                hint: activeFilterCount ? `${activeFilterCount} aktiv` : undefined,
                active: activeFilterCount > 0,
                onSelect: () => setFilterOpen(true),
              },
              {
                icon: 'download',
                label: 'CSV exportieren',
                onSelect: () =>
                  runMockListExport(
                    exportToCSV,
                    (filtered.length ? filtered : baseRows).map(toExportRow),
                    EXPORT_FIELDS,
                    'vorgaenge'
                  ),
              },
            ]}
            desktop={
              <>
                <MockBtn
                  icon="filter"
                  kind={activeFilterCount ? 'primary' : 'ghost'}
                  sm
                  title={
                    activeFilterCount
                      ? `Filter & Suchen (${activeFilterCount})`
                      : 'Filter & Suchen'
                  }
                  onClick={() => setFilterOpen(true)}
                />
                <MockBtn
                  icon="download"
                  kind="ghost"
                  sm
                  title="CSV exportieren"
                  onClick={() =>
                    runMockListExport(
                      exportToCSV,
                      (filtered.length ? filtered : baseRows).map(toExportRow),
                      EXPORT_FIELDS,
                      'vorgaenge'
                    )
                  }
                />
              </>
            }
          />
        </div>
        {showLifecycleToggle && !isMobile ? (
          <div className="listbar-lifecycle">{lifecycleToggle('stack')}</div>
        ) : null}
      </div>

      {serverPagination && serverPagination.totalLeads > 0 ? (
        <p className="m-0 mb-2" style={{ color: 'var(--text-3)', fontSize: 'var(--fs-meta)' }}>
          Seite {serverPagination.page} von {serverPagination.totalPages}:{' '}
          {filtered.length} von {serverPagination.totalLeads} Vorgängen angezeigt
        </p>
      ) : null}

      {isMobile ? (
        <MobileListFilterSheet
          open={filterOpen}
          onClose={() => setFilterOpen(false)}
          title="Filter & Suchen"
          footer={filterFooter}
        >
          {filterFields}
        </MobileListFilterSheet>
      ) : (
        <EditorSheet
          open={filterOpen}
          onClose={() => setFilterOpen(false)}
          title="Filter & Suchen"
          subtitle="Vorgänge eingrenzen"
          secondary={filterSecondary}
          primary={filterPrimary}
        >
          {filterFields}
        </EditorSheet>
      )}

      {selectedCount > 0 ? (
        <ListBulkBar
          selectedCount={selectedCount}
          onClear={() => setSelected({})}
          onExport={bulkExport}
          onDelete={() => setBulkDeleteOpen(true)}
          deleteDisabled={bulkDeletePending}
          deletePending={bulkDeletePending}
          selectAllFilteredLabel={
            showSelectAllFilteredLink ? `Alle ${filtered.length} Treffer auswählen` : undefined
          }
          onSelectAllFiltered={showSelectAllFilteredLink ? selectAllFiltered : undefined}
        />
      ) : null}

      <ConfirmPopup
        open={bulkDeleteOpen}
        onClose={() => {
          if (!bulkDeletePending) setBulkDeleteOpen(false)
        }}
        title={
          selectedRows.length === 1
            ? 'Vorgang löschen?'
            : `${selectedRows.length} Vorgänge löschen?`
        }
        danger
        busy={bulkDeletePending}
        confirmLabel={bulkDeletePending ? 'Wird gelöscht…' : 'Löschen'}
        confirmDisabled={selectedRows.length === 0}
        onConfirm={() => void runBulkDelete()}
      >
        <p className="m-0 mb-2" style={{ color: 'var(--text-3)' }}>
          Dauerhaft entfernen — Kunde bleibt erhalten.
        </p>
        <div style={{ fontSize: 'var(--fs-text)', color: 'var(--text-2)', lineHeight: 1.5 }}>
          {bulkDeletePending ? (
            'Bitte warten…'
          ) : selectedRows.length === 0 ? (
            <p className="m-0">
              Keine der ausgewählten Zeilen ist im aktuellen Filter sichtbar — bitte Filter
              anpassen oder Auswahl aufheben.
            </p>
          ) : (
            <>
              <p className="m-0 mb-2">
                {selectedRows.length === 1
                  ? 'Dieser Vorgang wird unwiderruflich gelöscht:'
                  : 'Diese Vorgänge werden unwiderruflich gelöscht:'}
              </p>
              <ul className="m-0 mb-0 pl-5" style={{ listStyle: 'disc' }}>
                {selectedRows.slice(0, 10).map((v) => (
                  <li key={rowKey(v)}>
                    {(v.titel || 'Ohne Titel').trim()}
                    {v.kundeName ? (
                      <span style={{ color: 'var(--text-3)' }}> · {v.kundeName}</span>
                    ) : null}
                  </li>
                ))}
              </ul>
              {selectedRows.length > 10 ? (
                <p className="m-0 mt-2" style={{ color: 'var(--text-3)', fontSize: 'var(--fs-meta)' }}>
                  + {selectedRows.length - 10} weitere
                </p>
              ) : null}
            </>
          )}
        </div>
      </ConfirmPopup>

      <PullToRefresh onRefresh={() => afterServerActionRefresh()}>
      <div
        className={cn('listcard listcard--cols vg-selectmode', visibleCols.zust && 'vg-mit-zust')}
        style={{ ['--list-cols' as string]: gridTemplateColumns }}
      >
        <div className="vg-row head">
          <ListRowCheck
            checked={allPageSelected}
            partial={
              !allPageSelected && displayItems.some((v) => selected[rowKey(v)])
            }
            onToggle={toggleSelectVisible}
            title={
              allPageSelected
                ? 'Auswahl dieser Ansicht aufheben'
                : 'Sichtbare Zeilen auswählen'
            }
          />
          {visibleCols.kunde ? (
          <MockSortHead
            col="kunde"
            sortCol={sortCol}
            sortDir={sortDir}
            onSort={(c) => toggleSort(c as SortCol)}
            resizable
            onResizePointerDown={(e) => startColResize('kunde', e)}
          >
            Kunde
          </MockSortHead>
          ) : null}
          {visibleCols.titel ? (
          <MockSortHead
            col="titel"
            sortCol={sortCol}
            sortDir={sortDir}
            onSort={(c) => toggleSort(c as SortCol)}
            resizable
            onResizePointerDown={(e) => startColResize('titel', e)}
          >
            Vorgang
          </MockSortHead>
          ) : null}
          {visibleCols.phase ? (
          <MockSortHead
            col="phase"
            sortCol={sortCol}
            sortDir={sortDir}
            onSort={(c) => toggleSort(c as SortCol)}
            resizable
            onResizePointerDown={(e) => startColResize('phase', e)}
          >
            Phase
          </MockSortHead>
          ) : null}
          {visibleCols.wert ? (
          <MockSortHead
            col="wert"
            sortCol={sortCol}
            sortDir={sortDir}
            onSort={(c) => toggleSort(c as SortCol)}
            right
            resizable
            onResizePointerDown={(e) => startColResize('wert', e)}
          >
            Wert
          </MockSortHead>
          ) : null}
          {visibleCols.datum ? (
          <MockSortHead
            col="datum"
            sortCol={sortCol}
            sortDir={sortDir}
            onSort={(c) => toggleSort(c as SortCol)}
            resizable
            onResizePointerDown={(e) => startColResize('datum', e)}
          >
            Fällig
          </MockSortHead>
          ) : null}
          {visibleCols.zust ? (
          <MockSortHead
            col="zust"
            sortCol={sortCol}
            sortDir={sortDir}
            onSort={(c) => toggleSort(c as SortCol)}
            resizable
            onResizePointerDown={(e) => startColResize('zust', e)}
          >
            Zuständig
          </MockSortHead>
          ) : null}
          {visibleCols.status ? (
          <MockSortHead
            col="status"
            sortCol={sortCol}
            sortDir={sortDir}
            onSort={(c) => toggleSort(c as SortCol)}
            resizable
            onResizePointerDown={(e) => startColResize('status', e)}
          >
            Status
          </MockSortHead>
          ) : null}
          <div />
        </div>

        {displayItems.length === 0 ? (
          <MockEmpty
            icon="folder-open"
            title={
              !showLifecycleToggle
                ? 'Keine Vorgänge'
                : lifecycle === 'erledigt'
                  ? 'Keine erledigten Vorgänge'
                  : 'Keine offenen Vorgänge'
            }
            hint={embedded ? undefined : vorgaengeEmptyHint({ showLifecycleToggle, lifecycle, filter })}
            action={
              showLifecycleToggle && lifecycle !== 'offen' ? (
                <MockBtn kind="ghost" onClick={() => setLifecycleFilter('offen')}>
                  Zu offenen Vorgängen
                </MockBtn>
              ) : undefined
            }
          />
        ) : (
          displayGroups.map((group) => {
            const hasKette = group.members.length > 1
            const v = group.head
            const key = rowKey(v)
            const ketteStatus = hasKette ? korrekturKetteListenStatus(group) : null
            const kind = ketteStatus?.kind ?? statusKind(v)
            const label = ketteStatus?.label ?? statusLabel(v)
            const del = () => {
              if (v.standalone) runDeleteStandaloneRechnung(v.entityId, router, v.titel)
              else runDeleteVorgang(v.leadId, router)
            }
            const copy = () => {
              if (v.phase === 'anfrage') runDuplicateAnfrage(v.leadId || v.entityId, router)
              else if (v.phase === 'angebot') runDuplicateAngebot(v.entityId, router)
              else if (v.phase === 'auftrag' || v.entityType === 'auftrag') {
                runDuplicateAuftrag(v.entityId, router)
              } else if (v.phase === 'rechnung') runDuplicateRechnung(v.entityId, router)
              else toast.info(TOAST.kopieren_fuer_diesen_typ_noch_nicht_verfuegbar)
            }
            // Aktionsmodell: Kopieren nur beim Angebot, Löschen nur solange Entwurf bzw. neue Anfrage.
            const kopierbar = v.phase === 'angebot' && label === 'Abgelehnt'
            const loeschbar = label === 'Entwurf' || (v.phase === 'anfrage' && label === 'Neu')
            const rowMenu: EntityMenuItem[] = [
              ...(kopierbar ? [{ icon: 'copy', label: 'Als neues Angebot', onClick: copy }] : []),
              ...(loeschbar ? ([{ icon: 'trash', label: 'Löschen', danger: true, onClick: del }] as EntityMenuItem[]) : []),
            ]
            const row = (
              <div
                className={cn('vg-row vg-row--vorgang', selected[key] && 'sel', flashKeys[key] && 'vg-row--flash', oeffnetKey === key && 'vg-row--oeffnet')}
                onClick={() => {
                  // Sofort sichtbar reagieren (Zeile gedrückt + Ladebalken oben), bis die Detailseite da ist
                  setOeffnetKey(key)
                  openDetail(v)
                }}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault()
                    openDetail(v)
                  }
                }}
              >
                <ListRowCheck
                  checked={Boolean(selected[key])}
                  onToggle={() => toggleSel(key)}
                />
                {visibleCols.kunde ? (
                  <div className="vg-kunde">
                    <span className="vg-kunde__name" title={v.kundeName ?? undefined}>
                      {v.kundeName ?? '—'}
                    </span>
                  </div>
                ) : null}
                {visibleCols.titel ? (
                  <div className="vg-vorgang">
                    {v.fotoUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        className="vg-foto"
                        src={v.fotoUrl}
                        alt=""
                        loading="lazy"
                        // Fehler vor der Hydration verpasst onError — dann gleich beim Einhängen ausblenden
                        ref={(el) => {
                          if (el && el.complete && el.naturalWidth === 0) el.style.display = 'none'
                        }}
                        onError={(e) => {
                          e.currentTarget.style.display = 'none'
                        }}
                      />
                    ) : null}
                    <div className="vg-vorgang__txt">
                      <div className="t" title={v.titel}>
                        {v.leistungTitel ? <span className="vg-leistung">{v.phase === 'anfrage' ? 'Leistung' : v.leistungTitel}</span> : null}
                        {v.titel}
                      </div>
                      {(() => {
                        const sub = [restrictKundeId ? null : v.kundeName, v.ortLabel].filter(Boolean).join(' · ')
                        return sub ? <div className="s">{sub}</div> : null
                      })()}
                    </div>
                  </div>
                ) : null}
                {visibleCols.phase ? (
                  <div className="vg-phase">
                    <span className="ph-neutral">
                      <MockIcon ctx="default" n={PHASE_META[v.phase].icon} size={13} />
                      {PHASE_META[v.phase].label}
                    </span>
                  </div>
                ) : null}
                {visibleCols.wert ? (
                  <div
                    className="vg-wert"
                    style={{
                      textAlign: 'right',
                      fontWeight: 500,
                      fontVariantNumeric: 'tabular-nums',
                      fontSize: 'var(--fs-text)',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {/* TEO: ohne Betrag nichts anzeigen (statt „—“), Tabelle zeigt einen leisen Strich */}
                    {v.wertLabel ?? (istTeo ? <span className="vg-leer">—</span> : '—')}
                  </div>
                ) : null}
                {visibleCols.datum ? (
                  <div className="vg-datum">
                    {v.faelligAm && !istErledigt(v) ? (
                      <span className={cn('vg-faellig', istUeberfaellig(v) && 'is-over')}>
                        <MockIcon ctx="default" n="clock" size={12} />
                        {formatDatum(v.faelligAm)}
                      </span>
                    ) : null}
                  </div>
                ) : null}
                {visibleCols.zust ? (
                  <div className="vg-zust">
                    {v.leadId ? (
                      <span className={cn('vg-zust__name', !v.zustaendigId && 'is-leer')}>
                        {teamName(v.zustaendigId) ?? 'Nicht zugeordnet'}
                      </span>
                    ) : null}
                  </div>
                ) : null}
                {visibleCols.status ? (
                  <div
                    className="vg-status"
                    style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}
                  >
                    {/* TEO: Notfall als lesbare Pille statt unerklärtem Punkt */}
                    {v.badges?.notfall && istTeo ? (
                      <MockBadge kind="storniert">Akut</MockBadge>
                    ) : v.badges?.notfall ? (
                      <span
                        className="inline-flex items-center gap-1"
                        title="Notfall"
                        aria-label="Notfall"
                      >
                        <span
                          aria-hidden
                          style={{
                            width: 8,
                            height: 8,
                            borderRadius: 999,
                            background: `var(--danger, ${C.redTx3})`,
                            display: 'inline-block',
                            flexShrink: 0,
                          }}
                        />
                      </span>
                    ) : null}
                    {v.badges?.wartet_freigabe && !ketteStatus ? (
                      <>
                        <MockBadge kind="warten">Warte auf HV</MockBadge>
                        <MockBadge kind={kind}>{label}</MockBadge>
                      </>
                    ) : (
                      <MockBadge kind={kind}>{label}</MockBadge>
                    )}
                  </div>
                ) : null}
                <div
                  className="vg-row-menu"
                  onClick={(e) => e.stopPropagation()}
                  onKeyDown={(e) => e.stopPropagation()}
                >
                  {rowMenu.filter((i) => i !== 'sep').length >= 2 ? <MockEntityRowMenu items={rowMenu} title="Aktionen" /> : null}
                </div>
              </div>
            )
            return (
              <div key={`kette:${group.rootId}`}>
                <SwipeRow
                  disabled={!isMobile}
                  leftActions={
                    isMobile && loeschbar
                      ? [{ icon: 'trash', label: 'Löschen', onClick: del, tone: 'danger' }]
                      : undefined
                  }
                  rightActions={
                    isMobile && kopierbar
                      ? [{ icon: 'copy', label: 'Kopieren', onClick: copy, tone: 'accent' }]
                      : undefined
                  }
                >
                  {row}
                </SwipeRow>
              </div>
            )
          })
        )}
        {displayItems.length > 0 ? (
          <div className="vg-aggregate" aria-label="Zusammenfassung">
            <div className="vg-aggregate__sum">
              <span>Summe</span>
              <b>
                {formatEuro(berechneVorgaengeListenSumme(filtered))}
              </b>
            </div>
            {selectedCount > 0 ? (
              <span className="vg-aggregate__sel">Auswahl {selectedCount}</span>
            ) : null}
          </div>
        ) : null}
      </div>
      </PullToRefresh>

      {isMobile ? (
        <ListInfiniteSentinel
          hasMore={serverPagination ? serverPageIndex + 1 < serverTotalPages : hasMore}
          onLoadMore={() => {
            if (serverPagination) goToServerPage(serverPagination.page + 1)
            else loadMore()
          }}
          shown={serverPagination ? Math.min((serverPageIndex + 1) * serverPageSize, serverTotal) : visibleCount}
          total={serverTotal}
          unit="Vorgänge"
        />
      ) : (
        <MockPager
          pageIndex={serverPageIndex}
          totalPages={serverTotalPages}
          total={serverTotal}
          pageSize={serverPageSize}
          unit="Vorgänge"
          onPageChange={(p) => goToServerPage(p)}
        />
      )}
    </div>
  )
}
