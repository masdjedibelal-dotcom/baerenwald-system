import type { Metadata, Viewport } from 'next'
import { Inter, Manrope } from 'next/font/google'
import './globals.css'
/* Mock-Listen/Shell-Klassen (.vg-row, .listbar, …) — Tokens liegen in globals.css */
import '../styles/mock-design-system.css'
import '../styles/staff-funnel.css'
/* Servus TEO: Website-Look (wirkt nur bei data-marke="teo") */
import '../styles/teo-website-look.css'
/* Servus TEO: Arbeits-Look des CRM (Inter, kleinere Radien, Linien statt Schatten) */
import '../styles/teo-arbeitslook.css'
import { istTeo, MARKE, MARKE_ID } from '@/lib/marke'

/* Servus TEO: Manrope (nur geladen, wenn die Marke TEO aktiv ist — CSS nutzt die Variable nur bei data-marke="teo") */
const ICON_DIR = istTeo ? '/icons/teo' : '/icons'
const teoSchrift = Manrope({ subsets: ['latin'], variable: '--font-teo', display: 'swap' })
/* Servus TEO CRM: Arbeitsschrift (Listen, Felder, Knöpfe); Manrope bleibt für Website-Look-Reste */
const teoAppSchrift = Inter({ subsets: ['latin'], variable: '--font-teo-app', display: 'swap' })

export const metadata: Metadata = {
  title: `${MARKE.name} CRM`,
  description: MARKE.nameLang,
  manifest: istTeo ? '/manifest-teo.json' : '/manifest.json',
  applicationName: MARKE.name,
  appleWebApp: {
    capable: true,
    title: MARKE.name,
    /* Mit viewport-fit=cover: Statusleiste über Content → Safe-Area-Insets greifen.
       TEO: heller Kopf → Statusleiste deckend hell, nichts scrollt darunter durch */
    statusBarStyle: istTeo ? 'default' : 'black-translucent',
  },
  icons: {
    icon: [
      { url: `${ICON_DIR}/pwa-192.png`, sizes: '192x192', type: 'image/png' },
      { url: `${ICON_DIR}/pwa-512.png`, sizes: '512x512', type: 'image/png' },
    ],
    apple: [{ url: `${ICON_DIR}/apple-touch-icon.png`, sizes: '180x180', type: 'image/png' }],
  },
}

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  maximumScale: 1,
  themeColor: MARKE.themeColor,
  /* Pflicht für env(safe-area-inset-*) in Home-Screen-PWA */
  viewportFit: 'cover',
}

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  return (
    <html lang="de" data-marke={MARKE_ID} className={istTeo ? `${teoSchrift.variable} ${teoAppSchrift.variable}` : undefined}>
      <body className="min-h-dvh bg-bw-bg text-bw-text antialiased">{children}</body>
    </html>
  )
}
