// Renders the link preview card (public/og.png, 1200x630). Needs @resvg/resvg-js, which is not a dependency of the app:
//   npm i --no-save @resvg/resvg-js && node docs/og-card.cjs public/og.png
const fs = require('fs')
const { Resvg } = require('@resvg/resvg-js')

const W = 1200
const H = 630
const UP = '#19a974'
const DOWN = '#ef6f61'

// A fixed, hand-shaped price path: a slide, a sharp drop that gets caught, then a climb.
const closes = [52, 54, 51, 49, 50, 47, 44, 45, 41, 33, 37, 42, 40, 44, 47, 46, 50, 54, 52, 57, 61, 59, 64, 68]
const chart = { x: 640, y: 150, w: 480, h: 300 }
const step = chart.w / closes.length
const Y = (v) => chart.y + chart.h - ((v - 18) / (72 - 18)) * chart.h
let candles = ''
let prev = 50
closes.forEach((close, i) => {
  const x = chart.x + i * step + step / 2
  const open = prev
  const high = Math.max(open, close) + 2 + (i % 3)
  const low = Math.min(open, close) - 2 - ((i + 1) % 3)
  const color = close >= open ? UP : DOWN
  const top = Y(Math.max(open, close))
  const height = Math.max(4, Math.abs(Y(open) - Y(close)))
  candles += `<line x1="${x}" y1="${Y(high)}" x2="${x}" y2="${Y(low)}" stroke="${color}" stroke-width="2.4" stroke-linecap="round"/>`
  candles += `<rect x="${x - 5.5}" y="${top}" width="11" height="${height}" rx="3.5" fill="${color}"/>`
  prev = close
})
const dot = (i, below, color) => {
  const x = chart.x + i * step + step / 2
  const y = below ? Y(Math.min(closes[i], closes[i - 1] ?? closes[i])) + 26 : Y(Math.max(closes[i], closes[i - 1] ?? closes[i])) - 26
  return { x, y, svg: `<circle cx="${x}" cy="${y}" r="7" fill="#fff" stroke="${color}" stroke-width="4"/>` }
}
const buy = dot(9, true, '#12a06a')
const burn = dot(10, true, '#f0983a')
const sell = dot(22, false, '#ee6b5b')

const font = `font-family="Geist, 'Segoe UI', 'Helvetica Neue', Arial, sans-serif"`
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <defs>
    <radialGradient id="a" cx="14%" cy="-8%" r="70%"><stop offset="0" stop-color="#5c68f0" stop-opacity="0.2"/><stop offset="1" stop-color="#5c68f0" stop-opacity="0"/></radialGradient>
    <radialGradient id="b" cx="98%" cy="-6%" r="60%"><stop offset="0" stop-color="#f0983a" stop-opacity="0.16"/><stop offset="1" stop-color="#f0983a" stop-opacity="0"/></radialGradient>
    <filter id="s" x="-10%" y="-10%" width="120%" height="130%"><feDropShadow dx="0" dy="14" stdDeviation="18" flood-color="#17191f" flood-opacity="0.1"/></filter>
  </defs>
  <rect width="${W}" height="${H}" fill="#f7f7f4"/>
  <rect width="${W}" height="${H}" fill="url(#a)"/>
  <rect width="${W}" height="${H}" fill="url(#b)"/>

  <g transform="translate(70 62) scale(1.05)">
    <path d="M60 22 L51 17 L44 19 L38 26 L30 34 L6 52 L28 48 L42 42 L50 32 L52 25 Z" fill="#17191f"/>
    <path d="M38 26 L8 10 L20 28 L30 34 Z" fill="#5c68f0"/>
    <path d="M30 34 L12 34 L4 30 L20 28 Z" fill="#5c68f0" opacity="0.55"/>
  </g>
  <text x="150" y="112" ${font} font-size="40" font-weight="600" fill="#17191f" letter-spacing="-1">Freewill</text>

  <text ${font} font-size="66" font-weight="600" fill="#17191f" letter-spacing="-2.6">
    <tspan x="70" y="262">A market maker</tspan>
    <tspan x="70" y="338">with a mind</tspan>
    <tspan x="70" y="414">of its own.</tspan>
  </text>
  <text ${font} font-size="25" fill="#474b54">
    <tspan x="70" y="478">An AI runs one coin's market with the coin's</tspan>
    <tspan x="70" y="512">own fees. Every move comes with a reason.</tspan>
  </text>
  <text x="70" y="576" ${font} font-size="23" font-weight="600" fill="#3f4bd0">freewill.help</text>

  <rect x="610" y="92" width="530" height="446" rx="34" fill="#ffffff" filter="url(#s)"/>
  <g stroke="#f0efeb" stroke-width="2">
    <line x1="640" y1="210" x2="1110" y2="210"/><line x1="640" y1="290" x2="1110" y2="290"/><line x1="640" y1="370" x2="1110" y2="370"/>
  </g>
  ${candles}
  ${buy.svg}${burn.svg}${sell.svg}

  <g filter="url(#s)">
    <rect x="648" y="438" width="454" height="84" rx="18" fill="#ffffff" stroke="#f0983a" stroke-width="2.5"/>
  </g>
  <circle cx="676" cy="466" r="6" fill="#fff" stroke="#f0983a" stroke-width="3.5"/>
  <text x="692" y="473" ${font} font-size="20" font-weight="600" fill="#17191f">Bought and burned</text>
  <text x="672" y="503" ${font} font-size="18" fill="#474b54">Sellers knocked the price down, so I stepped in.</text>
  <line x1="${burn.x}" y1="${burn.y + 9}" x2="${burn.x}" y2="438" stroke="#f0983a" stroke-width="2" stroke-dasharray="3 5"/>
</svg>`

const out = process.argv[2]
const png = new Resvg(svg, { fitTo: { mode: 'width', value: W }, font: { loadSystemFonts: true, defaultFontFamily: 'Segoe UI' } }).render().asPng()
fs.writeFileSync(out, png)
if (process.argv[3]) fs.writeFileSync(process.argv[3], svg)
console.log('wrote', out, png.length, 'bytes')
