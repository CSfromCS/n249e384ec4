#!/usr/bin/env node
// Turns screen.json (layout + values) into the data file the glasses read.
// Usage: node compose.mjs [screen.json] [990e9111618d.json] [--preview]
// No dependencies beyond Node 18+. Text widths come from vendor/pretext.mjs,
// Even Realities' own measurement of the glasses font (MIT, @evenrealities/pretext 0.1.4).
// If anything is wrong the output file is left untouched and the script exits 1.
import fs from 'node:fs'
import { getTextWidth, getAdvW, pxTruncate } from './vendor/pretext.mjs'

const args = process.argv.slice(2)
const PREVIEW = args.includes('--preview')
const [SPEC = 'screen.json', OUT = '990e9111618d.json'] = args.filter((a) => !a.startsWith('--'))

// ---- Fixed geometry of the glasses app (must match the installed app, 1.0.1+) ----
// Five full-width text bands of 2 lines each, no overlaps, no picture slots.
const LH = 28, TOP = 4, ROWS = 10, SPACE = getTextWidth(' ') || 5, MAX_BYTES = 512
const VIEWS = { card: { prefix: 'c', W: 352 }, expanded: { prefix: 'e', W: 576 } }

const errors = [], warnings = []
const spec = JSON.parse(fs.readFileSync(SPEC, 'utf8'))
const values = spec.values ?? {}
const fill = (s) => String(s ?? '').replace(/\{\{\s*([\w.-]+)\s*\}\}/g, (_, k) => (values[k] ?? '').toString())
const width = (s) => (s ? getTextWidth(s) : 0)

// ---- Boxes ----
function area(name, W, m) {
  const h = W / 2
  const A = {
    full: [m, W - 2 * m, 0, 10], top: [m, W - 2 * m, 0, 5], bottom: [m, W - 2 * m, 5, 5],
    left: [m, h - 2 * m, 0, 10], right: [h + m, h - 2 * m, 0, 10],
    tl: [m, h - 2 * m, 0, 5], tr: [h + m, h - 2 * m, 0, 5], bl: [m, h - 2 * m, 5, 5], br: [h + m, h - 2 * m, 5, 5],
  }[name]
  if (!A) throw new Error(`unknown area "${name}"`)
  return { x: A[0], w: A[1], row: A[2], rows: A[3] }
}
function box(item, view, scale) {
  const { W } = VIEWS[view]
  const m = item.margin ?? spec[view]?.margin ?? (view === 'card' ? 8 : 12)
  const b = item.area ? area(item.area, W, m) : { x: m, w: W - 2 * m, row: 0, rows: 1 }
  if (item.x != null) b.x = Math.round(item.x * scale)
  if (item.w != null) b.w = Math.round(item.w * scale)
  else if (item.x != null && !item.area) b.w = W - b.x
  if (item.row != null) b.row = item.row
  if (item.rows != null) b.rows = item.rows
  if (item.type === 'hline' || item.type === 'bar') b.rows = 1
  if (b.x < 0 || b.w <= 0 || b.x + b.w > W) errors.push(`${view}: item ${item.type} x/w outside 0..${W}`)
  if (b.row < 0 || b.rows <= 0 || b.row + b.rows > ROWS) errors.push(`${view}: item ${item.type} rows outside 0..${ROWS - 1}`)
  return b
}

function wrap(text, maxW) {
  const out = []
  for (const para of text.split('\n')) {
    let line = ''
    for (const word of para.split(' ')) {
      const cand = line ? `${line} ${word}` : word
      if (width(cand) <= maxW) { line = cand; continue }
      if (line) out.push(line)
      line = width(word) <= maxW ? word : pxTruncate(word, maxW)
    }
    out.push(line)
  }
  return out
}
function clip(lines, maxRows, maxW) {
  if (lines.length <= maxRows) return lines
  const kept = lines.slice(0, maxRows)
  kept[maxRows - 1] = pxTruncate(kept[maxRows - 1] + '...', maxW)
  if (!kept[maxRows - 1].endsWith('...')) kept[maxRows - 1] = pxTruncate(kept[maxRows - 1], maxW - width('...')) + '...'
  return kept
}

const BORDERS = {
  light: ['┌', '─', '┐', '│', '└', '┘'],
  heavy: ['┏', '━', '┓', '┃', '┗', '┛'],
  round: ['╭', '─', '╮', '│', '╰', '╯'],
}

// spans[row] = [{x, text, end}]
function place(view, scale, items, spans, images) {
  const push = (row, x, text) => { if (text) spans[row].push({ x, text, end: x + width(text) }) }
  for (let item of items) {
    let t = item.type ?? 'text'
    if (t === 'image') { errors.push(`${view}: pictures are not supported by the installed app`); continue }
    if (t === 'free') { t = 'text'; item = { area: 'full', ...item, type: 'text' } }
    const b = box(item, view, scale)
    if (errors.length) return
    if (t === 'hline' || t === 'bar') {
      const n = Math.floor(b.w / 20)
      let s
      if (t === 'hline') s = (item.style === 'heavy' ? '━' : '─').repeat(n)
      else {
        const v = Math.max(0, Math.min(1, Number(fill(item.value)) || 0))
        const f = Math.round(v * n)
        s = item.style === 'block' ? '█'.repeat(f) + '▁'.repeat(n - f) : '━'.repeat(f) + '─'.repeat(n - f)
      }
      push(b.row, b.x, s)
      continue
    }
    if (t === 'vline') {
      const ch = item.style === 'heavy' ? '┃' : '│'
      for (let r = b.row; r < b.row + b.rows; r++) push(r, b.x, ch)
      continue
    }
    if (t !== 'text') { errors.push(`${view}: unknown item type "${t}"`); continue }
    let { x, w, row, rows } = b
    if (item.border && item.border !== 'none') {
      const B = BORDERS[item.border]
      if (!B) { errors.push(`unknown border "${item.border}"`); continue }
      const n = Math.floor(w / 20)
      if (n < 3 || rows < 3) { errors.push(`${view}: border needs w>=60 and rows>=3`); continue }
      push(row, x, B[0] + B[1].repeat(n - 2) + B[2])
      push(row + rows - 1, x, B[4] + B[1].repeat(n - 2) + B[5])
      for (let r = row + 1; r < row + rows - 1; r++) { push(r, x, B[3]); push(r, x + (n - 1) * 20, B[3]) }
      x += 25; w = (n - 2) * 20 - 10; row += 1; rows -= 2
    }
    const lines = []
    if (item.label) lines.push(pxTruncate(fill(item.label), w))
    const body = Array.isArray(item.lines) ? item.lines.map(fill).join('\n') : fill(item.text)
    if (body.trim()) lines.push(...wrap(body, w))
    const shown = clip(lines, rows, w)
    const va = item.valign ?? 'top'
    const off = va === 'middle' ? Math.floor((rows - shown.length) / 2) : va === 'bottom' ? rows - shown.length : 0
    shown.forEach((ln, i) => {
      const tw = width(ln)
      const al = item.label && i === 0 ? item.labelAlign ?? item.align : item.align
      const dx = al === 'center' ? Math.floor((w - tw) / 2) : al === 'right' ? w - tw : 0
      push(row + off + i, x + Math.max(0, dx), ln)
    })
  }
}

function join(row, list, origin, cap, view) {
  let s = ''
  for (const sp of list.sort((a, b) => a.x - b.x)) {
    const target = sp.x - origin
    const cur = width(s)
    if (s && target < cur - 2) errors.push(`${view} row ${row}: "${sp.text}" overlaps text before it`)
    const n = Math.max(0, Math.round((target - cur) / SPACE))
    s += ' '.repeat(n) + sp.text
  }
  if (width(s) > cap) {
    warnings.push(`${view} row ${row}: line too wide, cut`)
    s = pxTruncate(s, cap)
  }
  return s
}

function pack(rowStrings) {
  const a = [...rowStrings]
  while (a.length && !a[a.length - 1]) a.pop()
  return a.join('\n')
}

// ---- Compose ----
const out = { _schema: 1 }
const previews = []
for (const [view, { prefix, W }] of Object.entries(VIEWS)) {
  const own = spec[view]?.items
  const items = own ?? spec.card?.items ?? []
  const scale = own || view === 'card' ? 1 : W / VIEWS.card.W
  const spans = Array.from({ length: ROWS }, () => [])
  place(view, scale, items, spans)
  const band = []
  for (let r = 0; r < ROWS; r++) band[r] = join(r, spans[r], 0, W - 1, view)
  for (let k = 0; k < 5; k++) out[`${prefix}b${k + 1}`] = pack(band.slice(2 * k, 2 * k + 2))
  // Blank the boxes that app 1.0.0 had, so an old install does not keep stale text.
  for (const k of ['r1', 'r2', 'f', 'i1', 'i2', 'i3', 'i4']) out[`${prefix}${k}`] = ''
  for (const [k, v] of Object.entries(out)) {
    if (!k.startsWith(prefix) || !/b\d$/.test(k)) continue
    if (Buffer.byteLength(v, 'utf8') > MAX_BYTES) errors.push(`${k}: over ${MAX_BYTES} bytes`)
    for (const ch of v) if (ch !== '\n' && getAdvW(ch.codePointAt(0)) === 0) { warnings.push(`${k}: "${ch}" is not in the glasses font`); break }
  }
  previews.push(`--- ${view} (${W}x288, rough: text starts at x/${SPACE}) ---`)
  for (let r = 0; r < ROWS; r++) {
    const cols = Math.ceil(W / SPACE)
    const line = Array(cols).fill(' ')
    for (const sp of spans[r]) {
      let c = Math.round(sp.x / SPACE)
      for (const ch of sp.text) { if (c < cols) line[c] = ch; c++ }
    }
    previews.push(`${String(r).padStart(2)}|${line.join('')}|`)
  }
}

for (const k of spec.legacy ?? ['thing', 'next', 'gym', 'note']) if (k in values) out[k] = String(values[k])

const json = JSON.stringify(out)
if (Buffer.byteLength(json) > 200 * 1024) errors.push('output over 200 KB')
for (const w of [...new Set(warnings)]) console.log('warn:', w)
if (PREVIEW || errors.length) console.log(previews.join('\n'))
if (errors.length) {
  for (const e of errors) console.log('error:', e)
  console.log(`Not written: ${errors.length} error(s)`)
  process.exit(1)
}
const prev = fs.existsSync(OUT) ? fs.readFileSync(OUT, 'utf8').trim() : ''
if (prev === json) console.log(`${OUT} unchanged`)
else { fs.writeFileSync(OUT, json + '\n'); console.log(`Wrote ${OUT} (${json.length} bytes)`) }
