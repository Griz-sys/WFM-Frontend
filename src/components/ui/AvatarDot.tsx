const COLOURS = ['#2f56c9', '#6d28d9', '#0f766e', '#b45309', '#be185d']

/** A person's first letter on a colour taken from their name: small, beside "Opened … by …". */
export function AvatarDot({ name }: { name: string }) {
  const letter = name.trim().charAt(0).toUpperCase() || '?'
  return (
    <span className="avatar-dot" style={{ background: COLOURS[letter.charCodeAt(0) % COLOURS.length] }} aria-hidden="true">
      {letter}
    </span>
  )
}
