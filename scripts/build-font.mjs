// Builds the app's one typeface, ShipLog Pixel, from the glyph drawings below: `npm run font`.
// It writes src/renderer/src/assets/shiplog-pixel.otf, which is checked in, so this only needs
// running again after changing a glyph.
//
// Each glyph is drawn on a grid: '#' is ink, '.' is paper, '/' starts the next row. Rows count down
// from the top of a capital letter (row 0) to the baseline (row 6); rows 7 and 8 are for descenders.
// A leading "2:" means the drawing starts at row 2. One grid square is 100 font units, and the font
// is 800 units to the em, so at font-size 16px every square is exactly 2 by 2 pixels.
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import opentype from 'opentype.js'

const GLYPHS = {
  A: '.###./#...#/#...#/#####/#...#/#...#/#...#',
  B: '####./#...#/#...#/####./#...#/#...#/####.',
  C: '.###./#...#/#..../#..../#..../#...#/.###.',
  D: '####./#...#/#...#/#...#/#...#/#...#/####.',
  E: '####/#.../#.../###./#.../#.../####',
  F: '####/#.../#.../###./#.../#.../#...',
  G: '.###./#...#/#..../#.###/#...#/#...#/.###.',
  H: '#...#/#...#/#...#/#####/#...#/#...#/#...#',
  I: '###/.#./.#./.#./.#./.#./###',
  J: '..##/...#/...#/...#/...#/#..#/.##.',
  K: '#...#/#..#./#.#../##.../#.#../#..#./#...#',
  L: '#.../#.../#.../#.../#.../#.../####',
  M: '#...#/##.##/#.#.#/#.#.#/#...#/#...#/#...#',
  N: '#...#/##..#/#.#.#/#.#.#/#..##/#...#/#...#',
  O: '.###./#...#/#...#/#...#/#...#/#...#/.###.',
  P: '####./#...#/#...#/####./#..../#..../#....',
  Q: '.###./#...#/#...#/#...#/#.#.#/#..#./.##.#',
  R: '####./#...#/#...#/####./#.#../#..#./#...#',
  S: '.###./#...#/#..../.###./....#/#...#/.###.',
  T: '#####/..#../..#../..#../..#../..#../..#..',
  U: '#...#/#...#/#...#/#...#/#...#/#...#/.###.',
  V: '#...#/#...#/#...#/#...#/.#.#./.#.#./..#..',
  W: '#...#/#...#/#...#/#.#.#/#.#.#/##.##/#...#',
  X: '#...#/#...#/.#.#./..#../.#.#./#...#/#...#',
  Y: '#...#/#...#/.#.#./..#../..#../..#../..#..',
  Z: '#####/....#/...#./..#../.#.../#..../#####',

  a: '2:.##./...#/.###/#..#/.###',
  b: '#.../#.../###./#..#/#..#/#..#/###.',
  c: '2:.##./#..#/#.../#..#/.##.',
  d: '...#/...#/.###/#..#/#..#/#..#/.###',
  e: '2:.##./#..#/####/#.../.###',
  f: '.##/#../###/#../#../#../#..',
  g: '2:.###/#..#/#..#/#..#/.###/...#/.##.',
  h: '#.../#.../###./#..#/#..#/#..#/#..#',
  i: '#/./#/#/#/#/#',
  j: '.#/../.#/.#/.#/.#/.#/.#/#.',
  k: '#.../#.../#..#/#.#./##../#.#./#..#',
  l: '#./#./#./#./#./#./.#',
  m: '2:##.#./#.#.#/#.#.#/#.#.#/#.#.#',
  n: '2:###./#..#/#..#/#..#/#..#',
  o: '2:.##./#..#/#..#/#..#/.##.',
  p: '2:###./#..#/#..#/#..#/###./#.../#...',
  q: '2:.###/#..#/#..#/#..#/.###/...#/...#',
  r: '2:#.##/##../#.../#.../#...',
  s: '2:.###/#.../.##./...#/###.',
  t: '1:#../###/#../#../#../.##',
  u: '2:#..#/#..#/#..#/#..#/.###',
  v: '2:#...#/#...#/.#.#./.#.#./..#..',
  w: '2:#...#/#.#.#/#.#.#/#.#.#/.#.#.',
  x: '2:#...#/.#.#./..#../.#.#./#...#',
  y: '2:#..#/#..#/#..#/#..#/.###/...#/.##.',
  z: '2:####/...#/.##./#.../####',

  0: '.###./#...#/#..##/#.#.#/##..#/#...#/.###.',
  1: '..#../.##../..#../..#../..#../..#../.###.',
  2: '.###./#...#/....#/...#./..#../.#.../#####',
  3: '.###./#...#/....#/..##./....#/#...#/.###.',
  4: '...#./..##./.#.#./#..#./#####/...#./...#.',
  5: '#####/#..../####./....#/....#/#...#/.###.',
  6: '.###./#..../#..../####./#...#/#...#/.###.',
  7: '#####/....#/...#./..#../..#../..#../..#..',
  8: '.###./#...#/#...#/.###./#...#/#...#/.###.',
  9: '.###./#...#/#...#/.####/....#/....#/.###.',

  '!': '#/#/#/#/#/./#',
  '"': '#.#/#.#',
  '#': '.#.#./.#.#./#####/.#.#./#####/.#.#./.#.#.',
  $: '..#../.####/#.#../.###./..#.#/####./..#..',
  '%': '##..#/##.#./...#./..#../.#.../.#.##/#..##',
  '&': '.##../#..#./#..#./.##../#.#.#/#..#./.##.#',
  "'": '#/#',
  '(': '.#/#./#./#./#./#./.#',
  ')': '#./.#/.#/.#/.#/.#/#.',
  '*': '1:#.#/.#./#.#',
  '+': '1:..#../..#../#####/..#../..#..',
  ',': '5:.#/.#/#.',
  '-': '3:###',
  '.': '6:#',
  '/': '..#/..#/.#./.#./.#./#../#..',
  ':': '3:#/././#',
  ';': '3:.#/../../.#/#.',
  '<': '1:..#/.#./#../.#./..#',
  '=': '3:###/.../###',
  '>': '1:#../.#./..#/.#./#..',
  '?': '.##./#..#/...#/..#./.#../..../.#..',
  '@': '.###./#...#/#.###/#.#.#/#.###/#..../.###.',
  '[': '##/#./#./#./#./#./##',
  '\\': '#../#../.#./.#./.#./..#/..#',
  ']': '##/.#/.#/.#/.#/.#/##',
  '^': '.#./#.#',
  _: '7:####',
  '`': '#./.#',
  '{': '..#/.#./.#./#../.#./.#./..#',
  '|': '#/#/#/#/#/#/#',
  '}': '#../.#./.#./..#/.#./.#./#..',
  '~': '3:.#.#/#.#.',

  '…': '6:#.#.#', // …
  '·': '3:#', // ·
  '•': '3:##/##', // •
  '×': '2:#.#/.#./#.#', // ×
  '−': '3:#####', // −
  '–': '3:####', // –
  '—': '3:######', // —
  '‘': '.#/#./#.', // ‘
  '’': '.#/.#/#.', // ’
  '“': '.#.#/#.#./#.#.', // “
  '”': '.#.#/.#.#/#.#.', // ”
  '→': '2:..#../...#./#####/...#./..#..', // →
  '▸': '2:#../##./###/##./#..', // ▸
  '✓': '1:....#/....#/...#./#.#../.#...', // ✓
  '°': '.#./#.#/.#.', // °
}

const UNIT = 100
const BASELINE_ROW = 6
const SPACE_WIDTH = 3

function parse(drawing) {
  const m = /^(\d):(.*)$/s.exec(drawing)
  const top = m ? Number(m[1]) : 0
  const rows = (m ? m[2] : drawing).split('/')
  const width = Math.max(...rows.map((r) => r.length))
  return { top, rows, width }
}

/** Traces the edge of the inked squares into closed outlines, so each glyph is one clean shape. */
function outlines({ top, rows, width }) {
  const on = (c, r) => r >= 0 && r < rows.length && c >= 0 && c < width && rows[r][c] === '#'
  // One edge for every side of an inked square that faces paper, walking anticlockwise round the square.
  const edges = new Map()
  const add = (x0, y0, x1, y1) => {
    const key = `${x0},${y0}`
    if (!edges.has(key)) edges.set(key, [])
    edges.get(key).push([x1, y1])
  }
  for (let r = 0; r < rows.length; r++) {
    for (let c = 0; c < width; c++) {
      if (!on(c, r)) continue
      const y0 = BASELINE_ROW - (r + top)
      const y1 = y0 + 1
      if (!on(c, r + 1)) add(c, y0, c + 1, y0)
      if (!on(c + 1, r)) add(c + 1, y0, c + 1, y1)
      if (!on(c, r - 1)) add(c + 1, y1, c, y1)
      if (!on(c - 1, r)) add(c, y1, c, y0)
    }
  }
  const loops = []
  for (const [start, list] of edges) {
    while (list.length) {
      const [sx, sy] = start.split(',').map(Number)
      const loop = [[sx, sy]]
      let [x, y] = list.pop()
      while (x !== sx || y !== sy) {
        loop.push([x, y])
        const next = edges.get(`${x},${y}`)
        ;[x, y] = next.pop()
      }
      // Drop the points in the middle of straight runs.
      const corners = loop.filter((p, i) => {
        const a = loop[(i + loop.length - 1) % loop.length]
        const b = loop[(i + 1) % loop.length]
        return (p[0] - a[0]) * (b[1] - p[1]) !== (p[1] - a[1]) * (b[0] - p[0])
      })
      loops.push(corners)
    }
  }
  return loops
}

function glyphPath(shape) {
  const p = new opentype.Path()
  for (const loop of outlines(shape)) {
    loop.forEach(([x, y], i) => (i === 0 ? p.moveTo(x * UNIT, y * UNIT) : p.lineTo(x * UNIT, y * UNIT)))
    p.close()
  }
  return p
}

const glyphs = [
  new opentype.Glyph({ name: '.notdef', unicode: 0, advanceWidth: 5 * UNIT, path: glyphPath(parse('####/#..#/#..#/#..#/#..#/#..#/####')) }),
  new opentype.Glyph({ name: 'space', unicode: 32, advanceWidth: SPACE_WIDTH * UNIT, path: new opentype.Path() }),
  new opentype.Glyph({ name: 'nbsp', unicode: 160, advanceWidth: SPACE_WIDTH * UNIT, path: new opentype.Path() }),
]
for (const [ch, drawing] of Object.entries(GLYPHS)) {
  const shape = parse(drawing)
  const code = ch.codePointAt(0)
  glyphs.push(
    new opentype.Glyph({
      name: `uni${code.toString(16).toUpperCase().padStart(4, '0')}`,
      unicode: code,
      advanceWidth: (shape.width + 1) * UNIT,
      path: glyphPath(shape),
    }),
  )
}

const font = new opentype.Font({
  familyName: 'ShipLog Pixel',
  styleName: 'Regular',
  unitsPerEm: 8 * UNIT,
  ascender: 8 * UNIT,
  descender: -2 * UNIT,
  glyphs,
})

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const out = path.join(root, 'src/renderer/src/assets/shiplog-pixel.otf')
mkdirSync(path.dirname(out), { recursive: true })
writeFileSync(out, Buffer.from(font.toArrayBuffer()))
console.log(`wrote ${path.relative(root, out)} (${glyphs.length} glyphs)`)

// SHIPLOG_FONT_DUMP=file.json also writes the parsed drawings, for previewing them outside the app.
if (process.env.SHIPLOG_FONT_DUMP) {
  const dump = Object.fromEntries(Object.entries(GLYPHS).map(([ch, d]) => [ch, parse(d)]))
  writeFileSync(process.env.SHIPLOG_FONT_DUMP, JSON.stringify(dump))
}
