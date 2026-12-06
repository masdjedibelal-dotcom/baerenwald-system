import { cn } from '@/lib/utils'

/** Portal-Registrierung = verknüpfter Auth-Account (`auth_user_id`). */
export function istPortalRegistriert(authUserId: string | null | undefined): boolean {
  return Boolean(String(authUserId ?? '').trim())
}

/** Grüner/roter Punkt: Portal registriert oder nicht (Listen + Mobile hinter Name). */
export function PortalRegistriertDot({
  registered,
  className,
  mitText = false,
}: {
  registered: boolean
  className?: string
  /** Tabelle am Rechner: Punkt mit Wort daneben (wie im Detail „Aktiv“ / „Nicht registriert“) */
  mitText?: boolean
}) {
  const label = registered ? 'Portal registriert' : 'Portal nicht registriert'
  if (mitText) {
    return (
      <span className={cn('portal-status', className)} title={label}>
        <span className={cn('dot', registered ? 'green' : 'red', 'shrink-0')} aria-hidden />
        <span className="portal-status__text">{registered ? 'Aktiv' : 'Nicht registriert'}</span>
      </span>
    )
  }
  return (
    <span
      className={cn('dot', registered ? 'green' : 'red', 'shrink-0', className)}
      title={label}
      aria-label={label}
      role="img"
    />
  )
}
