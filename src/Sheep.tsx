// Wool grows with your progress: shorn at the start, fully fluffy when everything is answered.
const PUFFS: [number, number, number][] = [
  [62, 62, 19], [132, 66, 18], [97, 48, 20], [48, 82, 17], [146, 86, 17], [80, 46, 17], [115, 48, 18],
  [60, 100, 17], [136, 102, 17], [98, 76, 25], [78, 106, 17], [118, 106, 17], [72, 82, 21], [122, 82, 21], [98, 108, 17],
]

export function Sheep({ progress = 1, black = false, crown = false, size = 150 }: { progress?: number; black?: boolean; crown?: boolean; size?: number }) {
  const shown = Math.round(progress * PUFFS.length)
  const wool = black ? "#565d8f" : "#ffffff"
  const line = black ? "#e8ebff" : "#1d2540"
  const face = black ? "#14173a" : "#1d2540"
  const skin = black ? "#7d83b5" : "#f6c9bd"
  return (
    <svg className="sheep" viewBox={crown ? "0 10 190 140" : "0 18 190 132"} width={size} height={size * ((crown ? 140 : 132) / 190)} aria-hidden="true">
      <g stroke={line} strokeWidth="8" strokeLinecap="round">
        <path d="M72 112v30M88 116v28M112 116v28M128 112v30" />
      </g>
      <ellipse cx="98" cy="84" rx="44" ry="31" fill={skin} stroke={line} strokeWidth="4" />
      {[line, wool].map((color, layer) => (
        <g key={layer} fill={color}>
          {PUFFS.slice(0, shown).map(([x, y, r], i) => (
            <circle key={i} className="puff" cx={x} cy={y} r={layer ? r : r + 4} />
          ))}
        </g>
      ))}
      <g className="head">
        <path d="M139 58q-16-4-19 8q12 7 21 1zM169 58q16-4 19 8q-12 7-21 1z" fill={face} stroke={line} strokeWidth="2" />
        <path d="M137 56q17-14 34 0q3 24-7 37q-10 8-20 0q-10-13-7-37z" fill={face} stroke={line} strokeWidth="2" />
        <circle cx="147" cy="68" r="5.5" fill="#fff" />
        <circle cx="162" cy="68" r="5.5" fill="#fff" />
        <circle cx="148.5" cy="69" r="2.5" fill="#1d2540" />
        <circle cx="163.5" cy="69" r="2.5" fill="#1d2540" />
        {shown > 0 && <path d="M138 55q-1-12 9-11q4-9 13-4q10-1 9 9q5 4 1 8q-16-9-32-2z" fill={wool} stroke={line} strokeWidth="3" strokeLinejoin="round" />}
        {crown && <path d="M136 46l-4-24 13 9 9-14 8 14 13-8-4 23q-17-7-35 0z" fill="#ffd02e" stroke={line} strokeWidth="3" strokeLinejoin="round" />}
      </g>
    </svg>
  )
}

export const Bolt = () => (
  <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
    <path d="M13.5 1.5 4 13.5h6.5L9 22.5l10.5-13H13z" fill="currentColor" />
  </svg>
)
