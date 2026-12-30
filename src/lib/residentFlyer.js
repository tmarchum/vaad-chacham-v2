// The flyer that invites a building's residents to join: the building's name,
// its own link and a QR of it, as a one-page A4 print view (print or save as PDF).
import QRCode from 'qrcode'
import { joinUrl } from './joinLink'
import { PORTRAIT, LANDSCAPE } from './residentFlyerTemplate'

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ))
}

function qrParts(text) {
  const { size, data } = QRCode.create(text, { errorCorrectionLevel: 'M' }).modules
  let path = ''
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) if (data[y * size + x]) path += `M${x} ${y}h1v1h-1z`
  }
  return { path, box: `-2 -2 ${size + 4} ${size + 4}` }
}

/**
 * @param {object} p
 * @param {object} p.building   { name, residents_room }: the room line shows only where there is a room
 * @param {string} p.code       the building's current join code
 * @param {boolean} [p.landscape]
 */
export function residentFlyerHtml({ building, code, landscape = false }) {
  const url = joinUrl(code)
  const qr = qrParts(url)
  const fill = {
    NAME: esc(building?.name),
    LINK: esc(url.replace(/^https:\/\//, '')),
    QRBOX: qr.box,
    QRPATH: qr.path,
  }
  const body = (landscape ? LANDSCAPE : PORTRAIT)
    .replace(/%%ROOM%%([\s\S]*?)%%\/ROOM%%/, (_, row) => (building?.residents_room ? row : ''))
    .replace(/%%(NAME|LINK|QRBOX|QRPATH)%%/g, (_, key) => fill[key])
  const [w, h] = landscape ? [297, 210] : [210, 297]

  // The artwork is drawn 1080px wide (1528 on its side) and scaled to the sheet;
  // the page box is a hair short of A4 so rounding never spills to a second page.
  return `<!doctype html>
<html lang="he" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>פלאייר לדיירים - ${fill.NAME}</title>
<link href="https://fonts.googleapis.com/css2?family=Heebo:wght@400;500;600;700;800;900&amp;display=swap" rel="stylesheet">
<style>
  @page { size: ${w}mm ${h}mm; margin: 0; }
  * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  body { margin: 0; background: #e2e8f0; }
  .sheet { width: ${w}mm; height: ${h - 0.4}mm; overflow: hidden; margin: 0 auto; background: #f3f6fc; }
  .art { zoom: ${landscape ? 0.7347 : 0.7349}; }
  .bar { text-align: center; padding: 14px; font-family: system-ui, sans-serif; }
  .bar button { font: inherit; font-weight: 700; padding: 10px 22px; border: 0; border-radius: 10px; background: #1e3a8a; color: #fff; cursor: pointer; }
  @media print { .bar { display: none; } body { background: none; } .sheet { margin: 0; } }
</style>
</head>
<body>
<div class="bar"><button onclick="window.print()">הדפסה / שמירה כ-PDF</button></div>
<div class="sheet"><div class="art">${body}</div></div>
<script>
window.addEventListener('load', function () {
  var go = function () { setTimeout(function () { try { window.print() } catch (e) { /* the button is there */ } }, 300) }
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(go, go); else go()
})
</script>
</body>
</html>`
}
