import type { Metadata } from 'next'
import { notFound } from 'next/navigation'

import { AkquiseListeClient } from '@/components/akquise/AkquiseListeClient'
import { istTeo } from '@/lib/marke'
import { ladeAkquise } from './actions'

export const metadata: Metadata = { title: 'Akquise' }
export const dynamic = 'force-dynamic'

/** Servus TEO: Hausverwaltungen anschreiben, anrufen, nachfassen (ersetzt die Akquise-Excel). */
export default async function AkquisePage() {
  if (!istTeo) notFound()
  const r = await ladeAkquise()
  if (!r.ok) notFound()
  return (
    <div>
      <div className="dh-title akq-seitentitel" style={{ marginBottom: 12 }}>
        Akquise
      </div>
      <AkquiseListeClient start={r.zeilen} />
    </div>
  )
}
