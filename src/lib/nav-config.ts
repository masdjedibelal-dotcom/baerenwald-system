import {
CREATE_ENTRY_LABELS,
createAnfrageHref,
createAngebotHref,
createRechnungHref,
} from '@/lib/crm/create-entry'
import { istTeo } from '@/lib/marke'
import { COPY_ROLE } from '@/lib/copy'

export type NavItemDef = {
  href: string
  /** Mock-Icon-Name für MockIcon `n=`. */
  iconName: string
  label: string
  exact?: boolean
  /** Zusätzliche Pfade, die diesen Eintrag aktiv markieren (z. B. Phasen-Routen unter Vorgänge). */
  activeAlso?: string[]
  /** Nur sichtbar, wenn WhatsApp angebunden ist (oder Staging-Testmodus) */
  nurWhatsApp?: boolean
}

export type NavGroupDef = {
  id: string
  label: string
  items: NavItemDef[]
}

function nav(
  href: string,
  iconName: string,
  label: string,
  exact?: boolean,
  activeAlso?: string[]
): NavItemDef {
  return {
    href,
    iconName,
    label,
    exact,
    activeAlso,
  }
}

/**
 * Sidebar Spec §3:
 * Arbeit = Dashboard · Vorgänge · Kunden · Partner
 * Organisation = Kalender · KI Analytics
 * unten abgesetzt: Einstellungen (Sidebar-Footer, nicht in Gruppen)
 */
export const SIDEBAR_NAV_GROUPS: NavGroupDef[] = [
  {
    id: 'arbeit',
    label: 'Arbeit',
    items: [
      nav('/', 'layout-dashboard', 'Dashboard', true),
      nav('/vorgaenge', 'folders', 'Vorgänge', false, [
        '/anfragen',
        '/angebote',
        '/auftraege',
        '/rechnungen',
      ]),
      { ...nav('/nachrichten', 'brand-whatsapp', 'Nachrichten'), nurWhatsApp: true },
      nav('/kunden', 'users', 'Kunden'),
      nav('/handwerker', 'tool', COPY_ROLE.partner),
    ],
  },
  // P16/P17: Kalender und KI Analytics entfallen (Streichliste)
]

/**
 * Bottom-Nav Spec §3: Dashboard · Vorgänge · + · Kunden · Mehr
 */
export const BOTTOM_NAV_ITEMS: NavItemDef[] = [
  nav('/', 'layout-dashboard', 'Dashboard', true),
  nav('/vorgaenge', 'folders', 'Vorgänge', false, [
    '/anfragen',
    '/angebote',
    '/auftraege',
    '/rechnungen',
  ]),
  nav('/kunden', 'users', 'Kunden'),
  { ...nav('/nachrichten', 'brand-whatsapp', 'Nachrichten'), nurWhatsApp: true },
]

/** Mobile Mehr-Screen (Kachel-Grid). */
export const MEHR_TILE_NAV: Array<{
  href: string
  iconName: string
  label: string
  desc: string
}> = [
  { href: '/handwerker', iconName: 'tool', label: COPY_ROLE.partner, desc: 'Ausführungspartner' },
  { href: '/einstellungen', iconName: 'settings', label: 'Einstellungen', desc: 'Firma & Team' },
  // Servus TEO: von Mietern/Eigentümern auf der Website genannte Verwaltungen (Akquise)
  ...(istTeo ? [{ href: '/akquise', iconName: 'checklist', label: 'Akquise', desc: 'Verwaltungen anschreiben' }] : []),
  ...(istTeo ? [{ href: '/kunden/genannte-verwaltungen', iconName: 'building', label: 'Genannte Verwaltungen', desc: 'Aus Website-Meldungen' }] : []),
]

export type RouteCta = { label: string; href: string }

export type RouteMetaDef = {
  title: string
  cta?: RouteCta
}

/** TopBar-Titel und CTAs pro Listen-Route. */
export const ROUTE_META: Record<string, RouteMetaDef> = {
  '/': { title: 'Dashboard' },
  '/vorgaenge': { title: 'Vorgänge' },
  '/anfragen': {
    title: 'Anfragen',
    cta: { label: CREATE_ENTRY_LABELS.anfrage, href: createAnfrageHref() },
  },
  '/auftraege': {
    title: 'Aufträge',
    cta: { label: CREATE_ENTRY_LABELS.anfrage, href: createAnfrageHref() },
  },
  '/rechnungen': {
    title: 'Rechnungen',
    cta: { label: CREATE_ENTRY_LABELS.rechnung, href: createRechnungHref() },
  },
  '/handwerker': { title: COPY_ROLE.partner },
  '/kunden': { title: 'Kunden' },
  '/akquise': { title: 'Akquise' },
  '/angebote': {
    title: 'Angebote',
    cta: { label: CREATE_ENTRY_LABELS.angebot, href: createAngebotHref() },
  },
  '/einstellungen': { title: 'Einstellungen' },
  '/mehr': { title: 'Mehr' },
  '/nachrichten': { title: 'Nachrichten' },
}

export const SECTION_LABELS: Record<string, string> = {
  vorgaenge: 'Vorgänge',
  anfragen: 'Anfragen',
  auftraege: 'Aufträge',
  rechnungen: 'Rechnungen',
  handwerker: COPY_ROLE.partner,
  kunden: 'Kunden',
  angebote: 'Angebote',
  einstellungen: 'Einstellungen',
  mehr: 'Mehr',
  nachrichten: 'Nachrichten',
}

export const SUB_LABELS: Record<string, Record<string, string>> = {
  einstellungen: {
    profil: 'Firma',
    firma: istTeo ? 'Firma' : 'Firma & Branding',
    benutzer: 'Team',
    preise: 'Preislisten',
    integration: 'Integrationen',
    compliance: 'Compliance',
    datenschutz: 'Datenschutz & DSGVO',
    felder: 'Custom Fields',
    gewerke: 'Gewerke',
    preisliste: 'Preisliste',
    vorlagen: 'Angebot-Vorlagen',
    benachrichtigungen: 'Benachrichtigungen',
  },
}

/** Hilfsfunktion: aktiver Nav-Eintrag inkl. Phasen-Routen. */
export function navItemIsActive(item: NavItemDef, pathname: string): boolean {
  if (item.exact) return pathname === item.href
  if (pathname === item.href || pathname.startsWith(`${item.href}/`)) return true
  return (item.activeAlso ?? []).some(
    (p) => pathname === p || pathname.startsWith(`${p}/`)
  )
}
