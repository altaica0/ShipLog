interface Props {
  /** One string per row. Each letter picks a colour from `colors`; anything else is left clear. */
  rows: readonly string[]
  colors: Record<string, string>
  className?: string
}

/** A small picture drawn on the same pixel grid as the panels. */
export default function PixelIcon({ rows, colors, className }: Props) {
  const w = rows[0].length
  const h = rows.length
  return (
    <svg
      className={className}
      viewBox={`0 0 ${w} ${h}`}
      shapeRendering="crispEdges"
      style={{ flex: 'none', width: `calc(var(--u) * ${w})`, height: `calc(var(--u) * ${h})` }}
      aria-hidden
    >
      {rows.flatMap((row, y) =>
        [...row].map((ch, x) => (colors[ch] ? <rect key={`${x},${y}`} x={x} y={y} width="1" height="1" fill={colors[ch]} /> : null)),
      )}
    </svg>
  )
}

export const CLOSE_ICON = ['k....k', '.k..k.', '..kk..', '..kk..', '.k..k.', 'k....k']
