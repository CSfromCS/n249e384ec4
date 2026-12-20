#!/usr/bin/env node
// g2-feed: keeps the One Thing glasses widget current.
// Every minute it takes the layout from the public repo's screen.json, fills the
// values from a private day plan plus live data (next event countdown, weather),
// runs the repo's own compose.mjs, and serves the result to the Even app.
// No dependencies beyond Node 18+ and git.
//
// Env:
//   G2_REPO_DIR    clone of the public layout repo (screen.json, compose.mjs, vendor/)   required
//   G2_PLAN_FILE   private day plan JSON (see README)                                    required
//   G2_PLAN_REPO   optional clone holding the plan; pulled every 5 min
//   G2_TOKEN       secret key: /g2/feed.json?key=<key> (or /g2/<key>.json)                 required in serve mode
//   G2_TOKEN_SHA256 optional sha256 hex of a second key accepted the same way
//   G2_PORT        default 8790, bound to 127.0.0.1 (Caddy in front)
//   G2_MODE        serve (default) | push (commit the data file to the public repo instead)
//   G2_LAT/G2_LON  weather location, default Melbourne CBD
//   G2_TZ          default Australia/Melbourne
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import crypto from 'node:crypto'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const run = promisify(execFile)
const env = process.env
const REPO = env.G2_REPO_DIR
const PLAN_FILE = env.G2_PLAN_FILE
const PLAN_REPO = env.G2_PLAN_REPO || ''
const TOKEN = env.G2_TOKEN || ''
// Optional: SHA-256 (hex) of a second key. Lets a key that lives only in the glasses app work
// without the key itself ever being stored or sent here.
const TOKEN_SHA256 = (env.G2_TOKEN_SHA256 || '').toLowerCase()
const PORT = Number(env.G2_PORT || 8790)
const MODE = env.G2_MODE || 'serve'
const LAT = env.G2_LAT || '-37.8136', LON = env.G2_LON || '144.9631'
const TZ = env.G2_TZ || 'Australia/Melbourne'
const DATA_NAME = '990e9111618d.json'

if (!REPO || !PLAN_FILE) { console.error('G2_REPO_DIR and G2_PLAN_FILE are required'); process.exit(1) }
if (MODE === 'serve' && !/^[A-Za-z0-9]{24,}$/.test(TOKEN)) { console.error('G2_TOKEN must be 24+ letters/digits'); process.exit(1) }

const log = (...a) => console.log(new Date().toISOString(), ...a)

// ---------- time helpers ----------
const fmtTime = (d) => {
  const s = d.toLocaleTimeString('en-AU', { timeZone: TZ, hour: 'numeric', minute: '2-digit', hour12: true })
  return s.replace(/\s?(am|pm)$/i, (m) => m.trim().toLowerCase()).replace(':00', '')
}
const dayKey = (d) => d.toLocaleDateString('en-CA', { timeZone: TZ })
const dayName = (d) => d.toLocaleDateString('en-AU', { timeZone: TZ, weekday: 'short' })
function until(ms) {
  const m = Math.round(ms / 60000)
  if (m < 1) return 'now'
  if (m < 60) return `in ${m}m`
  const h = Math.floor(m / 60), r = m % 60
  return r && h < 3 ? `in ${h}h ${r}m` : `in ${h}h`
}

// ---------- next event ----------
// events: [{ start, end?, label, allDay? }] ISO strings with offsets.
export function nextEvent(events, now = new Date(), fallback = 'Day is free') {
  const evs = (events || [])
    .filter((e) => e && e.start && e.label && !e.allDay)
    .map((e) => ({ ...e, s: new Date(e.start), e: e.end ? new Date(e.end) : null }))
    .filter((e) => !isNaN(e.s))
    .sort((a, b) => a.s - b.s)
  const cur = evs.find((e) => e.s <= now && e.e && now < e.e)
  const nxt = evs.find((e) => e.s > now)
  if (cur && (!nxt || nxt.s - now > 15 * 60000)) return `Now: ${cur.label}, till ${fmtTime(cur.e)}`
  if (!nxt) return fallback
  const when = dayKey(nxt.s) === dayKey(now) ? fmtTime(nxt.s) : `${dayName(nxt.s)} ${fmtTime(nxt.s)}`
  const soon = nxt.s - now < 12 * 3600000 ? `, ${until(nxt.s - now)}` : ''
  return `${nxt.label} ${when}${soon}`
}

// ---------- weather (Open-Meteo, no key) ----------
export function weatherText(j) {
  const t = Math.round(j.current.temperature_2m)
  const probs = (j.hourly?.precipitation_probability || []).slice(0, 4)
  const times = j.hourly?.time || []
  let rain = ''
  const i = probs.findIndex((p) => p >= 40)
  if (i >= 0) {
    const hr = Number(times[i]?.slice(11, 13))
    const label = isNaN(hr) ? '' : ` by ${hr % 12 || 12}${hr < 12 ? 'am' : 'pm'}`
    rain = i === 0 ? ` · rain ${probs[0]}%` : ` · rain${label}`
  }
  return `${t}°${rain}`
}

let weather = { text: '', at: 0 }
async function refreshWeather() {
  if (Date.now() - weather.at < 15 * 60000) return
  try {
    const u = `https://api.open-meteo.com/v1/forecast?latitude=${LAT}&longitude=${LON}` +
      `&current=temperature_2m&hourly=precipitation_probability&forecast_hours=4&timezone=${encodeURIComponent(TZ)}`
    const r = await fetch(u, { signal: AbortSignal.timeout(10000) })
    if (!r.ok) throw new Error(`HTTP ${r.status}`)
    weather = { text: weatherText(await r.json()), at: Date.now() }
  } catch (e) {
    log('weather failed:', e.message)
    weather.at = Date.now() - 10 * 60000 // retry in ~5 min, keep last text
  }
}

// ---------- git ----------
let lastPull = 0
async function pullRepos() {
  if (Date.now() - lastPull < 5 * 60000) return
  lastPull = Date.now()
  for (const dir of [REPO, PLAN_REPO].filter(Boolean)) {
    try { await run('git', ['-C', dir, 'pull', '--ff-only', '-q'], { timeout: 60000 }) }
    catch (e) { log('pull failed', path.basename(dir), (e.stderr || e.message).toString().trim().slice(0, 200)) }
  }
}


// ---------- flexible layout ----------
// The feed decides how many boxes to draw: 1 box fills the screen, 2 stack, 3 = one wide on top
// and two below, 4 = quarters. A box is { label?, text } where text may use {{value}} names.
// Boxes whose text comes out empty are skipped.
const AREAS = { 1: ['full'], 2: ['top', 'bottom'], 3: ['top', 'bl', 'br'], 4: ['tl', 'tr', 'bl', 'br'] }
const fillT = (s, v) => String(s ?? '').replace(/\{\{\s*([\w.-]+)\s*\}\}/g, (_, k) => (v[k] ?? '').toString())
export function boxesToItems(boxes, values) {
  const shown = (boxes || [])
    .filter((b) => b && fillT(b.text, values).trim())
    .slice(0, 4)
  if (!shown.length) return [{ area: 'full', text: values.time ? `${values.time}` : 'Nothing right now', align: 'center', valign: 'middle' }]
  return shown.map((b, i) => ({
    area: AREAS[shown.length][i],
    ...(b.label ? { label: String(b.label).toUpperCase() } : {}),
    text: String(b.text),
    align: b.align || 'center',
    valign: 'middle',
  }))
}
// Default boxes when the plan names none: the four planned values, empty ones dropped.
const DEFAULT_BOXES = [
  { label: 'Today', text: '{{thing}}' },
  { label: 'Next', text: '{{next}}' },
  { label: 'Gym', text: '{{gym}}' },
  { label: 'Note', text: '{{note}}' },
]

// ---------- compose ----------
let current = null // last good JSON string
let lastPushed = ''
let lastPushAt = 0
const readJSON = (f) => JSON.parse(fs.readFileSync(f, 'utf8'))

export function buildValues(screenValues, plan, now, weatherText) {
  const pv = plan?.values || {}
  const v = { ...pv }
  // No events list at all: leave next empty so its box is skipped. An empty list means a free day.
  v.next = nextEvent(plan?.events, now, pv.next ?? (Array.isArray(plan?.events) ? 'Day is free' : ''))
  const noteParts = [pv.note, weatherText].filter(Boolean)
  if (noteParts.length) v.note = noteParts.join('\n')
  v.time = fmtTime(now)
  v.weather = weatherText
  return v
}

async function tick() {
  await Promise.all([pullRepos(), refreshWeather()])
  let screen, plan = {}
  try { screen = readJSON(path.join(REPO, 'screen.json')) } catch (e) { log('screen.json unreadable:', e.message); return }
  try { plan = readJSON(PLAN_FILE) } catch (e) { log('plan unreadable:', e.message) }
  const values = buildValues(screen.values || {}, plan, new Date(), weather.text)
  // Layout: plan.screen (a whole screen.json) > plan.boxes > screen.json "boxes" > default boxes.
  let spec
  if (plan.screen && typeof plan.screen === 'object') spec = { ...plan.screen, values: { ...values, ...(plan.screen.values || {}) } }
  else {
    const boxes = Array.isArray(plan.boxes) ? plan.boxes : Array.isArray(screen.boxes) ? screen.boxes : DEFAULT_BOXES
    spec = { schema: 1, values, card: { margin: 8, items: boxesToItems(boxes, values) } }
  }
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'g2-'))
  const specF = path.join(tmp, 'screen.json'), outF = path.join(tmp, 'out.json')
  try {
    fs.writeFileSync(specF, JSON.stringify(spec))
    await run(process.execPath, [path.join(REPO, 'compose.mjs'), specF, outF], { cwd: REPO, timeout: 30000 })
    const out = fs.readFileSync(outF, 'utf8').trim()
    const parsed = JSON.parse(out)
    parsed._updated = new Date().toISOString()
    current = JSON.stringify(parsed)
    if (MODE === 'push') await push(out)
  } catch (e) {
    log('compose failed, keeping last screen:', (e.stdout || e.message).toString().trim().slice(-300))
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
}

// Push mode: commit the data file to the public repo, at most every 5 minutes.
async function push(out) {
  if (out === lastPushed || Date.now() - lastPushAt < 5 * 60000) return
  const f = path.join(REPO, DATA_NAME)
  if (fs.existsSync(f) && fs.readFileSync(f, 'utf8').trim() === out) { lastPushed = out; return }
  fs.writeFileSync(f, out + '\n')
  try {
    await run('git', ['-C', REPO, 'commit', '-qm', 'Live update', '--', DATA_NAME])
    await run('git', ['-C', REPO, 'push', '-q'], { timeout: 60000 })
    lastPushed = out; lastPushAt = Date.now()
  } catch (e) { log('push failed:', (e.stderr || e.message).toString().slice(0, 200)) }
}

// ---------- http ----------
if (MODE === 'serve') {
  const tokenBuf = Buffer.from(TOKEN)
  const hashBuf = /^[0-9a-f]{64}$/.test(TOKEN_SHA256) ? Buffer.from(TOKEN_SHA256, 'hex') : null
  const keyOk = (k) => {
    k = String(k || '')
    if (!/^[A-Za-z0-9]{24,128}$/.test(k)) return false
    const b = Buffer.from(k)
    if (b.length === tokenBuf.length && crypto.timingSafeEqual(b, tokenBuf)) return true
    if (hashBuf) return crypto.timingSafeEqual(crypto.createHash('sha256').update(k).digest(), hashBuf)
    return false
  }
  http.createServer((req, res) => {
    const u = new URL(req.url || '/', 'http://x')
    const url = u.pathname
    // Two ways in: the key in the path, or /g2/feed.json?key=<key> (the glasses app's setting).
    const pathKey = url.match(/^\/g2\/([A-Za-z0-9]+)\.json$/)?.[1]
    const allowed = req.method === 'GET' && (
      (url === '/g2/feed.json' && keyOk(u.searchParams.get('key'))) || (pathKey && pathKey !== 'feed' && keyOk(pathKey)))
    if (allowed && current) {
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
      return res.end(current)
    }
    if (req.method === 'GET' && url === '/healthz') {
      res.writeHead(current ? 200 : 503, { 'content-type': 'text/plain' })
      return res.end(current ? 'ok' : 'warming up')
    }
    res.writeHead(404); res.end()
  }).listen(PORT, '127.0.0.1', () => log(`g2-feed serving on 127.0.0.1:${PORT}`))
}

await tick()
setInterval(() => tick().catch((e) => log('tick error', e.message)), 60000)
