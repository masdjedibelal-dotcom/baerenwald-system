'use client'

import { MockBtn, MockChip } from '@/components/mock-ui'
import { MockField, MockInput, MockTextarea } from '@/components/mock-ui/MockForm'
import { EditorSheet } from '@/components/surfaces/EditorSheet'
import { Combobox } from '@/components/ui/Combobox'
import { RichTextEditor } from '@/components/ui/RichTextEditor'
import { CollapsibleMailPreview } from '@/components/ui/CollapsibleMailPreview'
import { toast } from '@/components/ui/app-toast'
import { useEffect, useMemo, useState } from 'react'
import {
  erfasseAnruf,
  ladeAkquiseMailVorlagen,
  sendeAkquiseMail,
  setzeMailAbgehakt,
  speichereAkquiseMailVorlage,
  vorschauAkquiseMail,
  type AkquiseMailVorlage,
} from '@/app/(dashboard)/akquise/actions'
import { ERGEBNISSE, akquiseVorlageFuellen, type AkquiseZeile } from '@/lib/akquise/model'

function inTagen(n: number): string {
  const d = new Date()
  d.setDate(d.getDate() + n)
  return d.toISOString().slice(0, 10)
}

/* ---------- Anruf ---------- */

export function AkquiseAnrufSheet({
  zeile,
  onClose,
  onSaved,
}: {
  zeile: AkquiseZeile | null
  onClose: () => void
  onSaved: (z: AkquiseZeile) => void
}) {
  const [ergebnis, setErgebnis] = useState('')
  const [notiz, setNotiz] = useState('')
  const [wv, setWv] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!zeile) return
    setErgebnis('')
    setNotiz('')
    setWv('')
  }, [zeile?.id]) // eslint-disable-line react-hooks/exhaustive-deps -- nur beim Öffnen leeren

  // Rückruf / Nicht erreicht → Wiedervorlage vorschlagen
  function waehle(e: string) {
    setErgebnis(e)
    if (!wv && (e === 'Rückruf' || e === 'Nicht erreicht')) setWv(inTagen(e === 'Rückruf' ? 2 : 7))
  }

  async function speichern() {
    if (!zeile) return
    setBusy(true)
    const r = await erfasseAnruf(zeile.id, { ergebnis, notiz, wiedervorlage: wv || null })
    setBusy(false)
    if (!r.ok) {
      toast.error(r.message)
      return
    }
    onSaved(r.zeile)
    toast.success('Anruf erfasst')
    onClose()
  }

  return (
    <EditorSheet
      open={zeile != null}
      onClose={onClose}
      title="Anruf erfassen"
      subtitle={zeile ? [zeile.firma, zeile.telefon].filter(Boolean).join(' · ') : null}
      primary={{ label: 'Speichern', onClick: () => void speichern(), disabled: !ergebnis, busy }}
    >
      <div className="akq-form">
        {zeile?.telefon ? (
          <a className="akq-tel" href={`tel:${zeile.telefon.replace(/\s/g, '')}`}>
            {zeile.telefon} anrufen
          </a>
        ) : null}
        <MockField label="Ergebnis" required>
          <div className="chiprow">
            {ERGEBNISSE.map((e) => (
              <MockChip key={e} active={ergebnis === e} onClick={() => waehle(e)}>
                {e}
              </MockChip>
            ))}
          </div>
        </MockField>
        <MockField label="Was wurde besprochen?">
          <MockTextarea rows={4} value={notiz} onChange={(e) => setNotiz(e.target.value)} placeholder="Gesprächspartner, Objekte, nächste Schritte…" />
        </MockField>
        <MockField label="Wiedervorlage">
          <div className="akq-wv">
            <MockInput type="date" value={wv} onChange={(e) => setWv(e.target.value)} />
            <div className="chiprow">
              {(
                [
                  ['Morgen', 1],
                  ['1 Woche', 7],
                  ['2 Wochen', 14],
                  ['1 Monat', 30],
                ] as const
              ).map(([l, n]) => (
                <MockChip key={l} active={wv === inTagen(n)} onClick={() => setWv(inTagen(n))}>
                  {l}
                </MockChip>
              ))}
            </div>
          </div>
        </MockField>
      </div>
    </EditorSheet>
  )
}

/* ---------- Mail ---------- */

export function AkquiseMailSheet({
  zeile,
  onClose,
  onSaved,
}: {
  zeile: AkquiseZeile | null
  onClose: () => void
  onSaved: (z: AkquiseZeile) => void
}) {
  const [vorlagen, setVorlagen] = useState<AkquiseMailVorlage[]>([])
  const [vorlageId, setVorlageId] = useState('')
  const [an, setAn] = useState('')
  const [betreff, setBetreff] = useState('')
  const [body, setBody] = useState('')
  const [preview, setPreview] = useState('')
  const [busy, setBusy] = useState(false)
  const [vorlageBlatt, setVorlageBlatt] = useState(false)
  const [vorlageName, setVorlageName] = useState('')

  useEffect(() => {
    if (!zeile) return
    setAn(zeile.email ?? '')
    setPreview('')
    let aktiv = true
    void ladeAkquiseMailVorlagen().then((r) => {
      if (!aktiv || !r.ok) return
      setVorlagen(r.vorlagen)
      // Standard: nach Brief → „Nachfassen“, sonst „Erstkontakt“
      const wunsch = zeile.brief_am ? 'Nachfassen' : 'Erstkontakt'
      const v = r.vorlagen.find((x) => x.name.startsWith(wunsch)) ?? r.vorlagen[0]
      if (v) uebernehme(v)
      else {
        setVorlageId('')
        setBetreff('')
        setBody('')
      }
    })
    return () => {
      aktiv = false
    }
  }, [zeile?.id]) // eslint-disable-line react-hooks/exhaustive-deps -- nur beim Öffnen vorbelegen

  function uebernehme(v: AkquiseMailVorlage) {
    if (!zeile) return
    setVorlageId(v.id)
    setBetreff(akquiseVorlageFuellen(v.betreff, zeile))
    setBody(akquiseVorlageFuellen(v.body_text, zeile))
  }

  // Vorschau (entprellt)
  useEffect(() => {
    if (!zeile || !body) return
    const t = setTimeout(() => {
      void vorschauAkquiseMail(zeile.id, body).then((r) => {
        if (r.ok) setPreview(r.html)
      })
    }, 500)
    return () => clearTimeout(t)
  }, [zeile, body])

  const optionen = useMemo(() => [{ value: '', label: 'Vorlage wählen…' }, ...vorlagen.map((v) => ({ value: v.id, label: v.name }))], [vorlagen])

  async function senden() {
    if (!zeile) return
    setBusy(true)
    const r = await sendeAkquiseMail(zeile.id, { an, betreff, bodyHtml: body, vorlageId: vorlageId || null })
    setBusy(false)
    if (!r.ok) {
      toast.error(r.message)
      return
    }
    onSaved(r.zeile)
    toast.success(`Mail an ${an} gesendet`)
    onClose()
  }

  async function nurAbhaken() {
    if (!zeile) return
    const r = await setzeMailAbgehakt(zeile.id, !zeile.mail_am)
    if (!r.ok) {
      toast.error(r.message)
      return
    }
    onSaved(r.zeile)
    toast.success(zeile.mail_am ? 'Häkchen entfernt' : 'Mail abgehakt')
    onClose()
  }

  async function vorlageSpeichern() {
    const r = await speichereAkquiseMailVorlage({ name: vorlageName, betreff, body_text: body })
    if (!r.ok) {
      toast.error(r.message)
      return
    }
    toast.success('Vorlage gespeichert')
    setVorlageBlatt(false)
    const neu = await ladeAkquiseMailVorlagen()
    if (neu.ok) setVorlagen(neu.vorlagen)
  }

  const gueltig = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(an.trim())
  const alternativen = (zeile?.email_alternativen ?? []).filter((e) => e !== an)

  return (
    <>
      <EditorSheet
        open={zeile != null}
        onClose={onClose}
        title="Mail schreiben"
        subtitle={zeile?.firma ?? null}
        size="lg"
        dirty={false}
        secondary={{
          label: zeile?.mail_am ? 'Häkchen entfernen' : 'Nur abhaken',
          kind: 'ghost',
          onClick: () => void nurAbhaken(),
        }}
        primary={{ label: 'Senden', icon: 'send', onClick: () => void senden(), disabled: !gueltig || !betreff.trim(), busy }}
      >
        <div className="akq-form">
          <MockField label="An" required>
            <MockInput type="email" value={an} onChange={(e) => setAn(e.target.value)} placeholder="Noch keine Adresse – bitte eintragen" />
          </MockField>
          {alternativen.length ? (
            <div className="akq-alternativen">
              <span>Auch gefunden:</span>
              {alternativen.map((e) => (
                <MockChip key={e} onClick={() => setAn(e)}>
                  {e}
                </MockChip>
              ))}
            </div>
          ) : null}
          {zeile && !zeile.email ? (
            <p className="akq-hinweis">
              Auf der Website stand keine Adresse.
              {zeile.website ? (
                <>
                  {' '}
                  <a href={zeile.impressum_url || zeile.website} target="_blank" rel="noreferrer">
                    Impressum öffnen
                  </a>
                </>
              ) : null}
            </p>
          ) : null}
          <div className="akq-vorlage">
            <Combobox
              label="Vorlage"
              id="akq-vorlage"
              name="akq-vorlage"
              options={optionen}
              value={vorlageId}
              placeholder="Auswählen…"
              onChange={(id) => {
                const v = vorlagen.find((x) => x.id === id)
                if (v) uebernehme(v)
                else setVorlageId('')
              }}
            />
          </div>
          <MockField label="Betreff" required>
            <MockInput value={betreff} onChange={(e) => setBetreff(e.target.value)} />
          </MockField>
          <MockField label="Nachricht">
            <RichTextEditor value={body} onChange={setBody} minHeight={200} />
          </MockField>
          <p className="akq-hinweis">
            Anrede („Guten Tag Herr …,“ wenn beim Ansprechpartner „Herr/Frau Name“ steht, sonst „Guten Tag,“), Gruß und Absender kommen automatisch dazu. Platzhalter in Vorlagen: {'{firma}'}, {'{ansprechpartner}'}.
          </p>
          <div>
            <MockBtn type="button" kind="ghost" sm icon="device-floppy" onClick={() => { setVorlageName(''); setVorlageBlatt(true) }}>
              Als Vorlage speichern
            </MockBtn>
          </div>
          {body ? <CollapsibleMailPreview previewHtml={preview} /> : null}
        </div>
      </EditorSheet>

      <EditorSheet
        open={vorlageBlatt}
        onClose={() => setVorlageBlatt(false)}
        title="Als Vorlage speichern"
        dirty={false}
        primary={{ label: 'Speichern', onClick: () => void vorlageSpeichern(), disabled: !vorlageName.trim() }}
      >
        <div className="akq-form">
          <MockField label="Name der Vorlage" required>
            <MockInput value={vorlageName} onChange={(e) => setVorlageName(e.target.value)} placeholder="z. B. Nachfassen Objekt-Check" />
          </MockField>
          <p className="akq-hinweis">Firmennamen im Text am besten durch {'{firma}'} ersetzen, dann passt die Vorlage für alle.</p>
        </div>
      </EditorSheet>
    </>
  )
}
