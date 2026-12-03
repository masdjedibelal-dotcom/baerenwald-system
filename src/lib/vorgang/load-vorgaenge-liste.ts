import { leadWartetAufHvStartFreigabe } from '@/lib/anfragen/anfrage-akut-schwelle'
import { logDbError } from '@/lib/errors/log-db-error'
import { auftragSummenAusPositionen } from '@/lib/rechnungen/zahlungsplan'
import { auftragPositionenToAngebotPositionen } from '@/lib/auftraege/auftrag-positionen-rechnung'
import type { AuftragPosition } from '@/lib/types'
import { filterOutLegacyDemoLeads } from '@/lib/legacy-demo-data'
import { filterKundenAngebote } from '@/lib/angebote/partner-einholung'
import { leadKontaktAnzeigeName,leadVertragsKundeId,resolveLeadPreisAnzeige } from '@/lib/lead-display-helpers'
import { kundeDisplayName } from '@/lib/kunde-stammdaten'
import { createClient } from '@/lib/supabase-server'
import { leadAuftraggeberEmbed,leadKundeEmbed } from '@/lib/supabase/lead-kunde-embed'
import type { LeadKanal } from '@/lib/types'
import { betragAnzeigeBrutto } from '@/lib/angebot-einfach'
import { auftragBrauchtHandwerkerAktion } from '@/lib/vorgang/handwerker-aktion-offen'
import {
  hatGestellteEndabrechnung,
  isPhaseWinningRechnung,
  mapAngebotStatusEinfach,
  resolveSatellitenRechnungVorgang,
  resolveStandaloneDirektrechnung,
  resolveVorgang,
} from '@/lib/vorgang/resolve-vorgang'
import { parseVorgangWertLabelEuro } from '@/lib/vorgang/vorgaenge-liste-summe'
import type { ResolvedVorgang,VorgangListeRow,VorgangPhase } from '@/lib/vorgang/types'
import { unterstatusLabel } from '@/lib/vorgang/vorgang-labels'
import { resolveListeWiederkehr } from '@/lib/vorgang/wiederkehrend'
import {
  hatAktivenAbschlagsplan,
  istRechnungGestelltOderBezahlt,
  parseZahlungsplan,
} from '@/lib/rechnungen/zahlungsplan'
import { formatEuro } from '@/lib/format/geld-datum'
import { istTeo } from '@/lib/marke'

export type { VorgangListeRow } from '@/lib/vorgang/types'

export { computeVorgaengeKpis, countVorgaengeByPhase } from '@/lib/vorgang/vorgaenge-kpis'
export type { VorgaengeKpis } from '@/lib/vorgang/vorgaenge-kpis'

const VORGAENGE_LEAD_SELECT = `
  id,
  status,
  kanal,
  situation,
  bereiche,
  plz,
  strasse,
  hausnummer,
  kontakt_name,
  kunde_id,
  auftraggeber_kunde_id,
  org_freigabe_status,
  hv_meldung_status,
  freigabe_bypass_grund,
  erfassung_von,
  anlass,
  funnel_daten,
  preis_min,
  preis_max,
  budget_ca,
  created_at,
  updated_at,
  kontakt_email,
  kontakt_telefon,
  notizen,
  ist_wiederkehrend,
  wiederkehr_turnus,
  ${leadKundeEmbed('id, name, vorname, nachname, typ')},
  ${leadAuftraggeberEmbed('id, name, vorname, nachname, typ, org_anzeigename')}
`

/** Lead nur als Vorgangsträger für ein Direkt-Angebot aus dem CRM angelegt (`funnel_daten.quelle`). */
export function istDirektAngebotTraeger(funnelDaten: unknown): boolean {
  return (
    !!funnelDaten &&
    typeof funnelDaten === 'object' &&
    !Array.isArray(funnelDaten) &&
    (funnelDaten as { quelle?: unknown }).quelle === 'crm_direkt_angebot'
  )
}

/** TEO: Leistung aus Website-Kachel oder Arbeitsplatz („Leistung anfragen“). */
function leistungTitel(funnelDaten: unknown): string | null {
  const fd = funnelDaten && typeof funnelDaten === 'object' && !Array.isArray(funnelDaten) ? (funnelDaten as Record<string, unknown>) : null
  const t = fd?.leistung_titel
  return typeof t === 'string' && t.trim() ? t.trim() : null
}

/** Erstes Foto einer Meldung (`funnel_daten.fotos`) für die Listen-Vorschau. */
function ersteFotoUrl(funnelDaten: unknown): string | null {
  const fd = funnelDaten && typeof funnelDaten === 'object' ? (funnelDaten as Record<string, unknown>) : null
  const fotos = fd?.fotos
  if (!Array.isArray(fotos)) return null
  for (const f of fotos) {
    if (typeof f === 'string' && /^https?:\/\//.test(f)) return f
    if (f && typeof f === 'object' && typeof (f as { url?: unknown }).url === 'string') return (f as { url: string }).url
  }
  return null
}

export type LoadVorgaengeListeOpts = {
  /** Nur Vorgänge dieses Kunden (statt globale Liste). */
  kundeId?: string
  /** Nur Vorgänge mit diesem Partner (über Auftragspositionen / Zuweisungen). */
  handwerkerId?: string
  /** Nur Vorgänge an diesem Verwaltungsobjekt (leads.kunde_objekt_id). */
  objektId?: string
  /** 1-basierte Seite (echte DB-Paginierung über crm_vorgaenge_lead_page). */
  page?: number
  /** Seitengröße 1–100, Default 50. */
  pageSize?: number
  /**
   * Alle Lead-Seiten laden (Kunde-/Objekt-/Partner-Einbettung).
   * Ignoriert page; pageSize = Batch-Größe für RPC.
   */
  fetchAllPages?: boolean
}

export type VorgaengeListePagination = {
  page: number
  pageSize: number
  totalLeads: number
  totalPages: number
}

async function resolveLeadIdsForPartner(
  handwerkerId: string
): Promise<string[]> {
  const ids = new Set<string>()
  const [posRes, zuwRes] = await Promise.all([
    await (() => { const db = createClient(); return db
        .from('auftrag_positionen')
        .select('auftrag_id')
        .eq('handwerker_id', handwerkerId)
        .limit(300) })(),
    await (() => { const db = createClient(); return db
        .from('angebot_handwerker')
        .select('angebot_id')
        .eq('handwerker_id', handwerkerId)
        .limit(200) })(),
  ])
  const auftragIds = Array.from(
    new Set(
      (posRes.data ?? [])
        .map((r) => String((r as { auftrag_id?: string }).auftrag_id ?? ''))
        .filter(Boolean)
    )
  )
  const angebotIds = Array.from(
    new Set(
      (zuwRes.data ?? [])
        .map((r) => String((r as { angebot_id?: string }).angebot_id ?? ''))
        .filter(Boolean)
    )
  )
  const [aufLeads, angLeads] = await Promise.all([
    auftragIds.length
      ? await (() => { const db = createClient(); return db.from('auftraege').select('lead_id').in('id', auftragIds) })()
      : Promise.resolve({ data: [] as { lead_id?: string }[] }),
    angebotIds.length
      ? await (() => { const db = createClient(); return db.from('angebote').select('lead_id').in('id', angebotIds) })()
      : Promise.resolve({ data: [] as { lead_id?: string }[] }),
  ])
  for (const row of [...(aufLeads.data ?? []), ...(angLeads.data ?? [])]) {
    const lid = String((row as { lead_id?: string }).lead_id ?? '')
    if (lid) ids.add(lid)
  }
  return Array.from(ids)
}

export async function loadVorgaengeListe(opts?: LoadVorgaengeListeOpts): Promise<{
  rows: VorgangListeRow[]
  error: string | null
  pagination?: VorgaengeListePagination | null
}> {
  try {
    return await loadVorgaengeListeInner(opts)
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'Vorgänge konnten nicht geladen werden.'
    console.error('loadVorgaengeListe', e)
    return { rows: [], error: msg, pagination: null }
  }
}

async function loadVorgaengeListeInner(opts?: LoadVorgaengeListeOpts): Promise<{
  rows: VorgangListeRow[]
  error: string | null
  pagination?: VorgaengeListePagination | null
}> {
  const supabase = createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) {
    return { rows: [], error: 'Sitzung abgelaufen — bitte erneut anmelden.', pagination: null }
  }

  const kundeId = opts?.kundeId?.trim() || null
  const handwerkerId = opts?.handwerkerId?.trim() || null
  const objektId = opts?.objektId?.trim() || null
  const scoped = Boolean(kundeId || handwerkerId || objektId)
  const fetchAllPages = Boolean(opts?.fetchAllPages ?? scoped)
  const pageSize = Math.min(100, Math.max(1, opts?.pageSize ?? 50))
  const page = Math.max(1, opts?.page ?? 1)

  const RECHNUNG_SELECT =
    'id, status, faellig_am, brutto, created_at, updated_at, auftrag_id, angebot_id, kunde_id, rechnung_art, abschlag_index, rechnungsnummer, ist_wiederkehrend, wiederkehr_turnus, ersetzt_durch, korrektur_von, korrektur_art, bezug_rechnung_id, richtung, beleg_typ, handwerker_id, angebot_handwerker_id, angebote(lead_id), auftraege(lead_id), kunden!kunde_id(id, name, vorname, nachname, typ), handwerker:handwerker_id(id, name, firma)'

  let handwerkerLeadIds: string[] | null = null
  if (handwerkerId) {
    handwerkerLeadIds = await resolveLeadIdsForPartner(handwerkerId)
    if (!handwerkerLeadIds.length) {
      return {
        rows: [],
        error: null,
        pagination: { page: 1, pageSize, totalLeads: 0, totalPages: 1 },
      }
    }
  }

  type LeadPageRow = { id: string; updated_at: string | null; total_count: number | string }
  const rpcArgsBase = {
    p_kunde_id: kundeId,
    p_objekt_id: objektId,
    p_lead_ids: handwerkerLeadIds,
  }

  let pageLeadIds: string[] = []
  let totalLeads = 0

  if (fetchAllPages) {
    let offset = 0
    for (;;) {
      const { data, error } = await supabase.rpc('crm_vorgaenge_lead_page', {
        ...rpcArgsBase,
        p_limit: pageSize,
        p_offset: offset,
      })
      if (error) {
        logDbError('loadVorgaengeListe:crm_vorgaenge_lead_page', error)
        return { rows: [], error: error.message, pagination: null }
      }
      const batch = (data ?? []) as LeadPageRow[]
      if (!batch.length) break
      totalLeads = Number(batch[0]?.total_count ?? 0)
      for (const row of batch) {
        const id = String(row.id ?? '')
        if (id) pageLeadIds.push(id)
      }
      offset += batch.length
      if (offset >= totalLeads || batch.length < pageSize) break
    }
  } else {
    const offset = (page - 1) * pageSize
    const { data, error } = await supabase.rpc('crm_vorgaenge_lead_page', {
      ...rpcArgsBase,
      p_limit: pageSize,
      p_offset: offset,
    })
    if (error) {
      logDbError('loadVorgaengeListe:crm_vorgaenge_lead_page', error)
      return { rows: [], error: error.message, pagination: null }
    }
    const batch = (data ?? []) as LeadPageRow[]
    totalLeads = Number(batch[0]?.total_count ?? 0)
    pageLeadIds = batch.map((r) => String(r.id ?? '')).filter(Boolean)
  }

  const totalPages = Math.max(1, Math.ceil(totalLeads / pageSize))
  const pagination: VorgaengeListePagination = {
    page: fetchAllPages ? 1 : page,
    pageSize,
    totalLeads,
    totalPages: fetchAllPages ? 1 : totalPages,
  }

  if (!pageLeadIds.length) {
    return { rows: [], error: null, pagination }
  }

  const leadsRes = await supabase
    .from('leads')
    .select(VORGAENGE_LEAD_SELECT)
    .in('id', pageLeadIds)
    .is('geloescht_am', null)

  if (leadsRes.error || !leadsRes.data) {
    return {
      rows: [],
      error: leadsRes.error?.message ?? 'Leads konnten nicht geladen werden.',
      pagination,
    }
  }

  // RPC-Reihenfolge (updated_at desc) beibehalten
  const leadById = new Map(
    (leadsRes.data ?? []).map((l) => [String((l as { id?: unknown }).id ?? ''), l])
  )
  const orderedLeads = pageLeadIds
    .map((id) => leadById.get(id))
    .filter((l): l is NonNullable<typeof l> => Boolean(l))

  const leadIds = pageLeadIds

  const emptySatellites = {
    data: [] as unknown[],
    error: null as { message: string } | null,
  }

  const [angeboteRes, auftraegeRes] = leadIds.length
    ? await Promise.all([
        await (() => { const db = createClient(); return db
            .from('angebote')
            .select(
              'id, lead_id, status, status_einfach, gesendet_am, gesendet_kunde_at, leistungsumfang, notizen, gesamt_fix, gesamt_min, gesamt_max, created_at, updated_at, ist_wiederkehrend, wiederkehr_turnus, ersetzt_durch, zahlungsplan, ist_partner_einholung, gueltig_bis'
            )
            .in('lead_id', leadIds)
            .order('created_at', { ascending: false })
            .limit(500) })(),
        await (() => { const db = createClient(); return db
            .from('auftraege')
            .select(
              'id, lead_id, angebot_id, status, titel, created_at, updated_at, ist_wiederkehrend, wiederkehr_turnus, ist_notfall, end_datum'
            )
            .in('lead_id', leadIds)
            .order('created_at', { ascending: false })
            .limit(500) })(),
      ])
    : [emptySatellites, emptySatellites]

  if (angeboteRes.error || auftraegeRes.error) {
    return {
      rows: [],
      error: angeboteRes.error?.message ?? auftraegeRes.error?.message ?? null,
    }
  }

  const auftragIds = (
    (auftraegeRes.data ?? []) as Array<{ id: string }>
  )
    .map((a) => a.id)
    .filter(Boolean)
  const angebotIds = (
    (angeboteRes.data ?? []) as Array<{ id: string }>
  )
    .map((a) => a.id)
    .filter(Boolean)

  const [rechnungenLinkedRes, rechnungenStandaloneRes, rechnungenEingehendRes, positionenRes] =
    await Promise.all([
    auftragIds.length || angebotIds.length
      ? await (async () => {
  const db = createClient()
  let q = db
            .from('rechnungen')
            .select(RECHNUNG_SELECT)
            .order('created_at', { ascending: false })
            .limit(scoped ? 200 : 500)
          if (auftragIds.length && angebotIds.length) {
            q = q.or(
              `auftrag_id.in.(${auftragIds.join(',')}),angebot_id.in.(${angebotIds.join(',')})`
            )
          } else if (auftragIds.length) {
            q = q.in('auftrag_id', auftragIds)
          } else {
            q = q.in('angebot_id', angebotIds)
          }
          return q
})()
      : Promise.resolve(emptySatellites),
    // Globale Liste Seite 1: Direktrechnungen ohne Lead. Scoped / weitere Seiten: überspringen.
    scoped || (!fetchAllPages && page > 1)
      ? Promise.resolve(emptySatellites)
      : await (() => { const db = createClient(); return db
            .from('rechnungen')
            .select(RECHNUNG_SELECT)
            .is('auftrag_id', null)
            .is('angebot_id', null)
            .order('created_at', { ascending: false })
            .limit(100) })(),
    scoped || (!fetchAllPages && page > 1)
      ? Promise.resolve(emptySatellites)
      : await (() => { const db = createClient(); return db
            .from('rechnungen')
            .select(RECHNUNG_SELECT)
            .eq('richtung', 'eingehend')
            .order('created_at', { ascending: false })
            .limit(200) })(),
    auftragIds.length
      ? await (() => { const db = createClient(); return db
            .from('auftrag_positionen')
            .select('id, auftrag_id, sort_order, handwerker_id, handwerker_status, aenderung_typ, typ, verguetung, gewerk_slug, gewerk_name, gewerk_block_key, leistung_name, beschreibung, einheit, menge, geschaetzt_std, preis_fix, preis_partner, lohn_fix, material_fix, stundensatz, stundensatz_kunde')
            .in('auftrag_id', auftragIds)
            .order('created_at', { ascending: false })
            .limit(scoped ? 800 : 2000) })()
      : Promise.resolve(emptySatellites),
  ])

  const rechnungenById = new Map<string, unknown>()
  for (const row of [
    ...(rechnungenLinkedRes.data ?? []),
    ...(rechnungenStandaloneRes.data ?? []),
    ...(rechnungenEingehendRes.data ?? []),
  ]) {
    const id = String((row as { id: string }).id)
    if (!rechnungenById.has(id)) rechnungenById.set(id, row)
  }
  const rechnungenRes = {
    data: Array.from(rechnungenById.values()),
    error:
      rechnungenLinkedRes.error ??
      rechnungenStandaloneRes.error ??
      rechnungenEingehendRes.error,
  }

  const err =
    rechnungenRes.error?.message ?? positionenRes.error?.message ?? null

  if (err) {
    return { rows: [], error: err }
  }

  type LeadRow = {
    id: string
    status: string
    kanal: LeadKanal
    situation: string | null
    bereiche: string[] | null
    plz: string | null
    kontakt_name: string | null
    kontakt_email: string | null
    kontakt_telefon: string | null
    notizen: string | null
    kunde_id: string | null
    auftraggeber_kunde_id: string | null
    org_freigabe_status: string | null
    hv_meldung_status: string | null
    freigabe_bypass_grund: string | null
    erfassung_von: string | null
    anlass: string | null
    funnel_daten: unknown
    preis_min: number | null
    preis_max: number | null
    budget_ca: number | null
    created_at: string
    updated_at: string
    ist_wiederkehrend?: boolean | null
    wiederkehr_turnus?: string | null
    kunden?: {
      id?: string | null
      name?: string | null
      vorname?: string | null
      nachname?: string | null
      typ?: string | null
    } | null
    auftraggeber?: {
      id?: string | null
      name?: string | null
      vorname?: string | null
      nachname?: string | null
      typ?: string | null
      org_anzeigename?: string | null
    } | null
  }

  const leads = filterOutLegacyDemoLeads(orderedLeads as unknown as LeadRow[])
  const angebote = filterKundenAngebote(
    (angeboteRes.data ?? []) as Array<{
      id: string
      lead_id: string
      status: string
      status_einfach: string | null
      gesendet_am: string | null
      gesendet_kunde_at: string | null
      leistungsumfang: string | null
      notizen: string | null
      gesamt_fix: number | null
      gesamt_min: number | null
      gesamt_max: number | null
      created_at: string
      updated_at: string | null
      ist_wiederkehrend?: boolean | null
      wiederkehr_turnus?: string | null
      ersetzt_durch?: string | null
      zahlungsplan?: unknown
      ist_partner_einholung?: boolean | null
      gueltig_bis?: string | null
    }>
  )
  const auftraege = (auftraegeRes.data ?? []) as Array<{
    id: string
    lead_id: string
    angebot_id: string | null
    status: string
    titel: string | null
    created_at: string
    updated_at: string | null
    ist_wiederkehrend?: boolean | null
    wiederkehr_turnus?: string | null
    ist_notfall?: boolean | null
    end_datum?: string | null
  }>
  const rechnungen = (rechnungenRes.data ?? []) as Array<{
    id: string
    status: string
    faellig_am: string | null
    brutto: number | null
    created_at: string
    updated_at: string | null
    auftrag_id: string | null
    kunde_id: string | null
    rechnung_art: string | null
    abschlag_index: number | null
    rechnungsnummer: string | null
    ist_wiederkehrend?: boolean | null
    wiederkehr_turnus?: string | null
    ersetzt_durch?: string | null
    korrektur_von?: string | null
    korrektur_art?: string | null
    bezug_rechnung_id?: string | null
    richtung?: string | null
    beleg_typ?: string | null
    handwerker_id?: string | null
    angebot_handwerker_id?: string | null
    angebote?: { lead_id: string | null } | { lead_id: string | null }[] | null
    auftraege?: { lead_id: string | null } | { lead_id: string | null }[] | null
    kunden?:
      | {
          id?: string | null
          name?: string | null
          vorname?: string | null
          nachname?: string | null
          typ?: string | null
        }
      | {
          id?: string | null
          name?: string | null
          vorname?: string | null
          nachname?: string | null
          typ?: string | null
        }[]
      | null
    handwerker?:
      | { id?: string | null; name?: string | null; firma?: string | null }
      | { id?: string | null; name?: string | null; firma?: string | null }[]
      | null
  }>

  type RechnungNorm = {
    id: string
    lead_id: string | null
    kunde_id: string | null
    kunde_name: string | null
    status: string
    faellig: string | null
    brutto: number | null
    created_at: string
    updated_at: string | null
    rechnung_art: string | null
    abschlag_index: number | null
    rechnungsnummer: string | null
    ist_wiederkehrend?: boolean | null
    wiederkehr_turnus?: string | null
    ersetzt_durch?: string | null
    korrektur_von?: string | null
    korrektur_art?: string | null
    bezug_rechnung_id?: string | null
    richtung: 'ausgehend' | 'eingehend'
    beleg_typ: string | null
    handwerker_id: string | null
    handwerker_name: string | null
    angebot_handwerker_id: string | null
  }

  const rechnungenAll: RechnungNorm[] = rechnungen.map((r) => {
    const leadId =
      pickEmbedLeadId(r.auftraege) ?? pickEmbedLeadId(r.angebote) ?? null
    const kundeEmbed = Array.isArray(r.kunden) ? r.kunden[0] : r.kunden
    const kundeName = kundeEmbed
      ? kundeDisplayName(kundeEmbed).trim() || null
      : null
    const hwEmbed = Array.isArray(r.handwerker) ? r.handwerker[0] : r.handwerker
    const hwName =
      hwEmbed?.firma?.trim() || hwEmbed?.name?.trim() || null
    const richtung =
      String(r.richtung ?? '').toLowerCase() === 'eingehend' ? 'eingehend' : 'ausgehend'
    return {
      id: r.id,
      lead_id: leadId,
      kunde_id: r.kunde_id?.trim() || kundeEmbed?.id?.trim() || null,
      kunde_name: kundeName && kundeName !== '—' ? kundeName : null,
      status: r.status,
      faellig: r.faellig_am,
      brutto: r.brutto,
      created_at: r.created_at,
      updated_at: r.updated_at,
      rechnung_art: r.rechnung_art,
      abschlag_index: r.abschlag_index,
      rechnungsnummer: r.rechnungsnummer,
      ist_wiederkehrend: r.ist_wiederkehrend,
      wiederkehr_turnus: r.wiederkehr_turnus,
      ersetzt_durch: r.ersetzt_durch ?? null,
      korrektur_von: r.korrektur_von ?? null,
      korrektur_art: r.korrektur_art ?? null,
      bezug_rechnung_id: r.bezug_rechnung_id ?? null,
      richtung,
      beleg_typ: String(r.beleg_typ ?? 'rechnung').toLowerCase() || 'rechnung',
      handwerker_id: r.handwerker_id?.trim() || null,
      handwerker_name: hwName,
      angebot_handwerker_id: r.angebot_handwerker_id?.trim() || null,
    }
  })

  const ausgehendAll = rechnungenAll.filter((r) => r.richtung !== 'eingehend')
  const eingehendAll = rechnungenAll.filter((r) => r.richtung === 'eingehend')

  const rechnungenNorm = ausgehendAll.filter(
    (r): r is RechnungNorm & { lead_id: string } => Boolean(r.lead_id)
  )
  const standaloneRechnungen = ausgehendAll.filter((r) => !r.lead_id)

  const angeboteByLead = groupBy(angebote, (a) => a.lead_id)
  const auftraegeByLead = groupBy(auftraege, (a) => a.lead_id)
  const rechnungenByLead = groupBy(rechnungenNorm, (r) => r.lead_id)

  const positionenByAuftrag = groupBy(
    (positionenRes.data ?? []) as Array<{
      auftrag_id: string
      handwerker_id: string | null
      handwerker_status: string | null
      preis_fix?: number | null
      menge?: number | null
      aenderung_typ?: string | null
      gewerk_slug?: string | null
      beschreibung?: string | null
    }>,
    (p) => p.auftrag_id
  )
  // Nächster Einsatz-Termin je Auftrag (Spalte „Fällig“)
  const einsatzTermineByAuftrag = new Map<string, string[]>()
  if (auftragIds.length) {
    const { data: einRows, error: einErr } = await createClient()
      .from('einsaetze')
      .select('auftrag_id, termin_von, status')
      .in('auftrag_id', auftragIds)
      .not('termin_von', 'is', null)
    if (einErr) logDbError('lib/vorgang/load-vorgaenge-liste:einsaetze', einErr)
    for (const e of (einRows ?? []) as Array<{ auftrag_id: string; termin_von: string; status?: string | null }>) {
      const st = String(e.status ?? '').toLowerCase()
      if (st === 'abgelehnt' || st === 'fertig' || st === 'erledigt') continue
      const list = einsatzTermineByAuftrag.get(e.auftrag_id) ?? []
      list.push(e.termin_von.slice(0, 10))
      einsatzTermineByAuftrag.set(e.auftrag_id, list)
    }
  }
  const hwAktionByAuftrag = new Map<string, boolean>()
  for (const [auftragId, pos] of Array.from(positionenByAuftrag.entries())) {
    hwAktionByAuftrag.set(auftragId, auftragBrauchtHandwerkerAktion(pos))
  }

  const rows: VorgangListeRow[] = []

  for (const lead of leads) {
    // Meldungen, die HV/Hausmeister noch nicht an uns weitergegeben haben, erst zeigen, wenn sie freigegeben sind
    if (leadWartetAufHvStartFreigabe(lead)) continue
    // Hilfs-Anfrage eines Direkt-Angebots ohne Angebot/Auftrag/Rechnung (Angebot gelöscht oder Wizard
    // ohne „Abbrechen“ verlassen) — kein echter Vorgang, sonst graue Zeile ohne Inhalt
    if (
      istDirektAngebotTraeger(lead.funnel_daten) &&
      !angeboteByLead.get(lead.id)?.length &&
      !auftraegeByLead.get(lead.id)?.length &&
      !rechnungenByLead.get(lead.id)?.length
    )
      continue
    const kundeName = leadKontaktAnzeigeName(lead, '') || null
    const kundeId = leadVertragsKundeId(lead)

    const leadAngebote = (angeboteByLead.get(lead.id) ?? []).map((a) => ({
      id: a.id,
      status: a.status,
      status_einfach: a.status_einfach,
      gesendet_am: a.gesendet_am,
      gesendet_kunde_at: a.gesendet_kunde_at,
      created_at: a.created_at,
      updated_at: a.updated_at,
      leistungsumfang: a.leistungsumfang,
      notizen: a.notizen,
      // Prod hat keine Spalte angebote.titel — Titel kommt aus leistungsumfang / Wizard-Meta in notizen
      titel: null as string | null,
      ist_wiederkehrend: a.ist_wiederkehrend,
      wiederkehr_turnus: a.wiederkehr_turnus,
    }))
    const leadAuftraege = (auftraegeByLead.get(lead.id) ?? []).map((a) => ({
      id: a.id,
      status: a.status,
      titel: a.titel,
      created_at: a.created_at,
      updated_at: a.updated_at,
      handwerkerAktionOffen: hwAktionByAuftrag.get(a.id) ?? false,
      ist_wiederkehrend: a.ist_wiederkehrend,
      wiederkehr_turnus: a.wiederkehr_turnus,
    }))
    const leadRechnungen = (rechnungenByLead.get(lead.id) ?? []).map((r) => ({
      id: r.id,
      status: r.status,
      faellig: r.faellig,
      created_at: r.created_at,
      updated_at: r.updated_at,
      rechnung_art: r.rechnung_art,
      abschlag_index: r.abschlag_index,
      rechnungsnummer: r.rechnungsnummer,
      brutto: r.brutto,
      ist_wiederkehrend: r.ist_wiederkehrend,
      wiederkehr_turnus: r.wiederkehr_turnus,
      beleg_typ: r.beleg_typ,
      ersetzt_durch: r.ersetzt_durch ?? null,
      korrektur_von: r.korrektur_von ?? null,
      korrektur_art: r.korrektur_art ?? null,
      bezug_rechnung_id: r.bezug_rechnung_id ?? null,
    }))
    /** Stamm-Resolver ohne Gutschriften (die nur als Erledigt-Satelliten erscheinen). */
    const leadRechnungenStamm = leadRechnungen.filter(
      (r) => String(r.beleg_typ ?? '').toLowerCase() !== 'gutschrift'
    )

    const resolveInput = {
      lead: {
        id: lead.id,
        status: lead.status,
        situation: lead.situation,
        funnel_daten: lead.funnel_daten,
        kanal: lead.kanal,
        org_freigabe_status: lead.org_freigabe_status,
        hv_meldung_status: lead.hv_meldung_status,
        freigabe_bypass_grund: lead.freigabe_bypass_grund,
        erfassung_von: lead.erfassung_von,
        anlass: lead.anlass,
        kontakt_name: lead.kontakt_name,
        plz: lead.plz,
        bereiche: lead.bereiche,
        created_at: lead.created_at,
        updated_at: lead.updated_at,
        ist_wiederkehrend: lead.ist_wiederkehrend,
        wiederkehr_turnus: lead.wiederkehr_turnus,
      },
      angebote: leadAngebote,
      auftraege: leadAuftraege,
      rechnungen: leadRechnungenStamm,
    }

    const resolved = resolveVorgang(resolveInput)
    const wiederkehr = resolveListeWiederkehr({
      phase: resolved.phase,
      entityId: resolved.entityId,
      lead: resolveInput.lead,
      angebote: leadAngebote,
      auftraege: leadAuftraege,
      rechnungen: leadRechnungenStamm,
    })

    const handwerkerIds = Array.from(
      new Set(
        (auftraegeByLead.get(lead.id) ?? []).flatMap((a) =>
          (positionenByAuftrag.get(a.id) ?? [])
            .map((p) => p.handwerker_id)
            .filter((id): id is string => Boolean(id?.trim()))
        )
      )
    )

    const wertLabelForRechnung = (rechnungId: string | null): string | null => {
      if (!rechnungId) return null
      const rechnung = leadRechnungen.find((r) => r.id === rechnungId)
      if (rechnung?.brutto == null) return null
      return `${formatEuro(Number(rechnung.brutto))}`
    }

    const leadListenSummeEuro = computeLeadListenSummeEuro({
      lead,
      angebote: angeboteByLead.get(lead.id) ?? [],
      auftraege: auftraegeByLead.get(lead.id) ?? [],
      rechnungen: leadRechnungenStamm,
    })

    const wertLabelForPhase = (phase: VorgangPhase, entityId: string): string | null => {
      if (phase === 'anfrage') {
        const label = resolveLeadPreisAnzeige(
          lead.kanal,
          lead.budget_ca,
          lead.preis_min,
          lead.preis_max,
          lead.funnel_daten
        )
        return label === '—' ? null : label
      }
      if (phase === 'rechnung') return wertLabelForRechnung(entityId)
      if (phase === 'angebot') {
        const ang = (angeboteByLead.get(lead.id) ?? []).find((a) => a.id === entityId)
        return angebotBetragLabel(ang)
      }
      if (phase === 'auftrag') {
        const auf = (auftraegeByLead.get(lead.id) ?? []).find((a) => a.id === entityId)
        const pos = positionenByAuftrag.get(entityId) ?? []
        // Gleicher Rechenkern wie im Auftragsdetail (Positionen, Regie, Nachlass-Zeile).
        const aktive = pos.filter((p) => String(p.aenderung_typ ?? '').toLowerCase() !== 'entfernt')
        const { netto: posNetto, brutto } = auftragSummenAusPositionen(
          auftragPositionenToAngebotPositionen(aktive as unknown as AuftragPosition[])
        )
        if (posNetto > 0) {
          return `${formatEuro(brutto)}`
        }
        const leadAngs = angeboteByLead.get(lead.id) ?? []
        const linked = auf?.angebot_id
          ? leadAngs.find((a) => a.id === auf.angebot_id)
          : null
        if (linked) return angebotBetragLabel(linked)
        for (const a of leadAngs) {
          const label = angebotBetragLabel(a)
          if (label) return label
        }
        return null
      }
      return null
    }

    // Abgeschlossener Auftrag ohne Voll-/Schlussrechnung → bleibt in Phase Auftrag (wie die Detailseite),
    // Status „Rechnung fehlt“, zählt als Offen. Reine Abschläge gewinnen die Phase nicht (isPhaseWinningRechnung).
    const leadAngRaw = angeboteByLead.get(lead.id) ?? []
    const hatAbschlagsplan = leadAngRaw.some((a) =>
      hatAktivenAbschlagsplan(parseZahlungsplan(a.zahlungsplan))
    )

    // Auch mit Abschlagsplan: ohne gestellte Schlussrechnung bleibt der Vorgang offen
    // (Abschläge/Schluss nicht vergessen).
    const rechnungAusstehend =
      resolved.phase === 'auftrag' &&
      resolved.unterstatus === 'abgeschlossen' &&
      !leadRechnungenStamm.some(hatGestellteEndabrechnung)

    const listPhase: VorgangPhase = resolved.phase
    const listUnterstatus = rechnungAusstehend ? 'ausstehend' : resolved.unterstatus
    const listUnterstatusLabel =
      resolved.badges.wartet_freigabe
        ? resolved.unterstatusLabel
        : rechnungAusstehend
          ? unterstatusLabel('rechnung', 'ausstehend')
          : resolved.unterstatusLabel
    const listEntityType: VorgangPhase = rechnungAusstehend ? 'auftrag' : resolved.entityType
    const listDetailHref = rechnungAusstehend
      ? `/auftraege/${resolved.entityId}`
      : detailHrefForPhase(resolved.phase, resolved.entityId, lead.id)

    const heute = new Date().toISOString().slice(0, 10)
    const faelligFuerPhase = (): string | null => {
      if (listPhase === 'anfrage') return null
      if (listPhase === 'angebot') {
        return (angeboteByLead.get(lead.id) ?? []).find((a) => a.id === resolved.entityId)?.gueltig_bis ?? null
      }
      if (listPhase === 'auftrag' && !rechnungAusstehend) {
        // Nächster Einsatz (frühester offener Start ab heute), sonst geplantes Ende
        const naechster = (einsatzTermineByAuftrag.get(resolved.entityId) ?? [])
          .filter((t) => t >= heute)
          .sort()[0]
        if (naechster) return naechster
        return (auftraegeByLead.get(lead.id) ?? []).find((a) => a.id === resolved.entityId)?.end_datum ?? null
      }
      if (listPhase === 'rechnung' && !rechnungAusstehend) {
        return leadRechnungen.find((r) => r.id === resolved.entityId)?.faellig ?? null
      }
      return null
    }
    const adr = lead as { strasse?: string | null; hausnummer?: string | null }
    const ortLabel = [adr.strasse?.trim(), adr.hausnummer?.trim()].filter(Boolean).join(' ') || null

    const leistung = leistungTitel(lead.funnel_daten)
    rows.push({
      ...resolved,
      phase: listPhase,
      faelligAm: faelligFuerPhase(),
      fotoUrl: ersteFotoUrl(lead.funnel_daten),
      leistungTitel: leistung,
      ortLabel,
      unterstatus: listUnterstatus,
      unterstatusLabel: listUnterstatusLabel,
      needsAction: rechnungAusstehend ? true : resolved.needsAction,
      entityType: listEntityType,
      leadId: lead.id,
      kundeId,
      kundeName,
      wertLabel: wertLabelForPhase(resolved.phase, resolved.entityId),
      listenSummeEuro: leadListenSummeEuro,
      listeSummeZaehlen: true,
      detailHref: listDetailHref,
      handwerkerIds,
      ist_wiederkehrend: wiederkehr.ist_wiederkehrend,
      wiederkehr_turnus: wiederkehr.wiederkehr_turnus,
      kontaktTelefon: lead.kontakt_telefon ?? null,
      kontaktEmail: lead.kontakt_email ?? null,
      ersetzt_durch:
        resolved.phase === 'angebot'
          ? (angeboteByLead.get(lead.id) ?? []).find((a) => a.id === resolved.entityId)
              ?.ersetzt_durch ?? null
          : listPhase === 'rechnung' && !rechnungAusstehend
            ? (rechnungenByLead.get(lead.id) ?? []).find((r) => r.id === resolved.entityId)
                ?.ersetzt_durch ?? null
            : null,
      korrektur_von:
        listPhase === 'rechnung' && !rechnungAusstehend
          ? (rechnungenByLead.get(lead.id) ?? []).find((r) => r.id === resolved.entityId)
              ?.korrektur_von ?? null
          : null,
      korrektur_art:
        listPhase === 'rechnung' && !rechnungAusstehend
          ? (rechnungenByLead.get(lead.id) ?? []).find((r) => r.id === resolved.entityId)
              ?.korrektur_art ?? null
          : null,
      bezug_rechnung_id:
        listPhase === 'rechnung' && !rechnungAusstehend
          ? (rechnungenByLead.get(lead.id) ?? []).find((r) => r.id === resolved.entityId)
              ?.bezug_rechnung_id ?? null
          : null,
    })

    // Abschläge als eigene Zeilen (auch wenn Stamm als „Rechnung ausstehend“ läuft).
    // Nach Voll-/Schlussrechnung: weitere Rechnungen als Satelliten.
    // Bei Abschlagsplan: nur gestellte Abschlag-/Schlussrechnungen (keine Entwürfe, kein Gesamt).
    const showSatelliten =
      resolved.phase === 'rechnung' ||
      resolved.phase === 'auftrag' ||
      rechnungAusstehend
    if (showSatelliten) {
      for (const r of leadRechnungen) {
        const istGutschrift = String(r.beleg_typ ?? '').toLowerCase() === 'gutschrift'
        // Storno-Gutschrift gehört zur Korrektur — nicht als eigene Vorgangs-Card
        if (istGutschrift) continue
        const istKorrekturEntwurf =
          r.status === 'entwurf' && Boolean(String(r.korrektur_von ?? '').trim())
        // Normale Entwürfe ausblenden; Korrektur-Entwürfe behalten
        if (r.status === 'entwurf' && !istKorrekturEntwurf) continue
        if (resolved.entityId === r.id) continue
        const art = (r.rechnung_art ?? 'voll').trim().toLowerCase()
        const istStorniert = r.status === 'storniert'
        if (!istKorrekturEntwurf) {
          if (hatAbschlagsplan) {
            if (art !== 'abschlag' && art !== 'schluss') continue
            if (!istStorniert && !istRechnungGestelltOderBezahlt(r.status)) continue
          } else if (resolved.phase === 'auftrag' || rechnungAusstehend) {
            // Bei Auftrag-Stamm: Abschläge + Schlussrechnung als Satelliten
            if (art !== 'abschlag' && art !== 'schluss') continue
          }
        }
        const sat: ResolvedVorgang = resolveSatellitenRechnungVorgang(resolveInput, r)
        const satWieder = resolveListeWiederkehr({
          phase: 'rechnung',
          entityId: r.id,
          lead: resolveInput.lead,
          angebote: leadAngebote,
          auftraege: leadAuftraege,
          rechnungen: leadRechnungenStamm,
        })
        rows.push({
          ...sat,
          leadId: lead.id,
          kundeId,
          kundeName,
          wertLabel: wertLabelForRechnung(r.id),
          faelligAm: r.faellig ?? null,
          listenSummeEuro: leadListenSummeEuro,
          listeSummeZaehlen: false,
          detailHref: detailHrefForPhase('rechnung', r.id, lead.id),
          handwerkerIds,
          ist_wiederkehrend: satWieder.ist_wiederkehrend,
          wiederkehr_turnus: satWieder.wiederkehr_turnus,
          ersetzt_durch: r.ersetzt_durch ?? null,
          korrektur_von: r.korrektur_von ?? null,
          korrektur_art: r.korrektur_art ?? null,
          bezug_rechnung_id: r.bezug_rechnung_id ?? null,
          belegTyp: 'rechnung',
          rechnungRichtung: 'ausgehend',
        })
      }
    }
  }

  for (const r of standaloneRechnungen) {
    const istGutschrift = r.beleg_typ === 'gutschrift'
    // Storno-Gutschrift nur in der Korrektur-Detailansicht, nicht als Vorgangs-Card
    if (istGutschrift) continue
    const nr = r.rechnungsnummer?.trim()
    const titel = nr
      ? `Rechnung ${nr}`
      : r.kunde_name?.trim() || 'Direktrechnung'
    const resolved = resolveStandaloneDirektrechnung({
      rechnung: {
        id: r.id,
        status: r.status,
        faellig: r.faellig,
        created_at: r.created_at,
        updated_at: r.updated_at,
        rechnung_art: r.rechnung_art ?? 'voll',
        abschlag_index: r.abschlag_index,
        rechnungsnummer: r.rechnungsnummer,
        brutto: r.brutto,
        ist_wiederkehrend: r.ist_wiederkehrend,
        wiederkehr_turnus: r.wiederkehr_turnus,
        beleg_typ: r.beleg_typ,
      },
      titel,
      kundeName: r.kunde_name,
    })
    const wertLabel =
      r.brutto == null
        ? null
        : `${formatEuro(Number(r.brutto))}`
    const listenSummeEuro =
      r.brutto == null ? null : Math.round(Number(r.brutto))
    rows.push({
      ...resolved,
      titel,
      unterstatusLabel: unterstatusLabel('rechnung', resolved.unterstatus),
      kanalMeta: 'Direktkunde',
      leadId: '',
      kundeId: r.kunde_id,
      kundeName: r.kunde_name,
      wertLabel,
      faelligAm: r.faellig ?? null,
      listenSummeEuro,
      // Stornierte nicht in der offenen Summe
      listeSummeZaehlen: r.status !== 'storniert',
      detailHref: detailHrefForPhase('rechnung', r.id, ''),
      handwerkerIds: [],
      ist_wiederkehrend: Boolean(r.ist_wiederkehrend),
      wiederkehr_turnus: r.wiederkehr_turnus ?? null,
      standalone: true,
      ersetzt_durch: r.ersetzt_durch ?? null,
      korrektur_von: r.korrektur_von ?? null,
      korrektur_art: r.korrektur_art ?? null,
      bezug_rechnung_id: r.bezug_rechnung_id ?? null,
      rechnungRichtung: 'ausgehend',
      belegTyp: 'rechnung',
    })
  }

  for (const r of eingehendAll) {
    if (r.status === 'storniert' && false) {
      /* storniert = abgelehnt — weiter anzeigen */
    }
    const nr = r.rechnungsnummer?.trim()
    const partner = r.handwerker_name?.trim() || 'Partner'
    const titel = nr
      ? `Eingangsrechnung ${nr}`
      : `Eingangsrechnung · ${partner}`
    const unter =
      r.status === 'bezahlt'
        ? 'bezahlt'
        : r.status === 'storniert'
          ? 'storniert'
          : 'gesendet'
    const wertLabel =
      r.brutto == null
        ? null
        : `${formatEuro(Number(r.brutto))}`
    const listenSummeEuro =
      r.brutto == null ? null : Math.round(Number(r.brutto))
    rows.push({
      phase: 'rechnung',
      unterstatus: unter,
      unterstatusLabel:
        unter === 'bezahlt'
          ? 'Überwiesen'
          : unter === 'storniert'
            ? 'Abgelehnt'
            : 'Offen',
      needsAction: unter === 'gesendet',
      actor: unter === 'gesendet' ? 'bw' : null,
      badges: {},
      ueberfaellig: false,
      kanalMeta: 'Eingehend · Partner',
      titel,
      entityId: r.id,
      entityType: 'rechnung',
      updatedAt: r.updated_at ?? r.created_at,
      leadId: r.lead_id ?? '',
      kundeId: r.kunde_id,
      kundeName: r.handwerker_name || r.kunde_name,
      wertLabel,
      listenSummeEuro,
      listeSummeZaehlen: true,
      detailHref: detailHrefForPhase('rechnung', r.id, r.lead_id ?? ''),
      handwerkerIds: r.handwerker_id ? [r.handwerker_id] : [],
      ist_wiederkehrend: false,
      wiederkehr_turnus: null,
      standalone: !r.lead_id,
      ersetzt_durch: r.ersetzt_durch ?? null,
      rechnungRichtung: 'eingehend',
      angebotHandwerkerId: r.angebot_handwerker_id,
    })
  }

  // Servus TEO: zuständiges Teammitglied je Vorgang (eigene Abfrage — fehlt die Spalte noch, bleibt die Liste heil)
  if (istTeo) {
    const ids = [...new Set(rows.map((r) => r.leadId).filter(Boolean))]
    if (ids.length) {
      const zRes = await supabase.from('leads').select('id, zustaendig_id').in('id', ids)
      if (zRes.error) logDbError('lib/vorgang/load-vorgaenge-liste:leads.zustaendig_id', zRes.error)
      else {
        const map = new Map(
          ((zRes.data ?? []) as unknown as { id: string; zustaendig_id: string | null }[]).map((z) => [z.id, z.zustaendig_id])
        )
        for (const r of rows) r.zustaendigId = map.get(r.leadId) ?? null
      }
    }
  }

  rows.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))

  return { rows, error: null, pagination }
}

function angebotBetragLabel(
  ang:
    | {
        gesamt_fix?: number | null
        gesamt_min?: number | null
        gesamt_max?: number | null
      }
    | null
    | undefined
): string | null {
  if (!ang) return null
  const label = betragAnzeigeBrutto(ang.gesamt_fix, ang.gesamt_min, ang.gesamt_max)
  return label === '—' ? null : label
}

function euroFromAngebotRow(
  ang:
    | {
        gesamt_fix?: number | null
        gesamt_min?: number | null
        gesamt_max?: number | null
      }
    | null
    | undefined
): number | null {
  return parseVorgangWertLabelEuro(angebotBetragLabel(ang))
}

function computeLeadListenSummeEuro(input: {
  lead: {
    kanal: LeadKanal
    budget_ca: number | null
    preis_min: number | null
    preis_max: number | null
    funnel_daten: unknown
  }
  angebote: Array<{
    id: string
    status: string
    status_einfach: string | null
    gesamt_fix: number | null
    gesamt_min: number | null
    gesamt_max: number | null
  }>
  auftraege: Array<{
    id: string
    status: string
    angebot_id: string | null
  }>
  rechnungen: Array<{
    id: string
    status: string
    rechnung_art?: string | null
    brutto?: number | null
    created_at: string
    updated_at?: string | null
  }>
}): number | null {
  for (const auf of input.auftraege) {
    if (auf.status === 'storniert') continue
    const linked = auf.angebot_id
      ? input.angebote.find((a) => a.id === auf.angebot_id)
      : null
    let euro = euroFromAngebotRow(linked)
    if (euro == null) {
      for (const ang of input.angebote) {
        euro = euroFromAngebotRow(ang)
        if (euro != null) break
      }
    }
    if (euro != null) return euro
  }

  for (const ang of input.angebote) {
    const st = mapAngebotStatusEinfach({ ...ang, created_at: '' })
    if (st === 'abgelehnt' || st === 'ersetzt' || st === 'storniert') continue
    const euro = euroFromAngebotRow(ang)
    if (euro != null) return euro
  }

  const winning = input.rechnungen.filter(isPhaseWinningRechnung)
  if (winning.length) {
    const newest = [...winning].sort((a, b) =>
      (b.updated_at ?? b.created_at).localeCompare(a.updated_at ?? a.created_at)
    )[0]
    const brutto = Number(newest?.brutto)
    if (Number.isFinite(brutto) && brutto > 0) return Math.round(brutto)
  }

  const label = resolveLeadPreisAnzeige(
    input.lead.kanal,
    input.lead.budget_ca,
    input.lead.preis_min,
    input.lead.preis_max,
    input.lead.funnel_daten
  )
  return parseVorgangWertLabelEuro(label === '—' ? null : label)
}

function pickEmbedLeadId(
  embed: { lead_id: string | null } | { lead_id: string | null }[] | null | undefined
): string | null {
  if (!embed) return null
  if (Array.isArray(embed)) return embed[0]?.lead_id?.trim() || null
  return embed.lead_id?.trim() || null
}

function groupBy<T>(items: T[], keyFn: (x: T) => string): Map<string, T[]> {
  const m = new Map<string, T[]>()
  for (const item of items) {
    const k = keyFn(item)
    if (!k) continue
    const arr = m.get(k) ?? []
    arr.push(item)
    m.set(k, arr)
  }
  return m
}

export function detailHrefForPhase(phase: VorgangPhase, entityId: string, leadId: string): string {
  switch (phase) {
    case 'anfrage':
      return `/anfragen/${leadId}`
    case 'angebot':
      return `/angebote/${entityId}`
    case 'auftrag':
      return `/auftraege/${entityId}`
    case 'rechnung':
      return `/rechnungen/${entityId}`
    default:
      return `/anfragen/${leadId}`
  }
}
