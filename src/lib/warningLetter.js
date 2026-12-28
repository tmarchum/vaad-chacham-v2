// A formal debt warning letter ("מכתב התראה"), rendered as a clean A4 print
// view the browser can save as PDF or print for registered mail. No PDF library
// is needed — this keeps Hebrew/RTL correct and adds no dependency.

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ))
}

const fmtILS = (n) => `${(Math.round((Number(n) || 0) * 100) / 100).toLocaleString('he-IL')} ₪`

/**
 * Open a print-ready warning letter for a collection case.
 * @param {object} p
 * @param {object} p.building  building row (name)
 * @param {object} p.caseRow   collection_case row (resident_name, unit_number, total_debt, months_overdue)
 * @param {object} [p.unit]    unit row (number, floor) for a fallback address line
 * @param {number} [p.deadlineDays=14] days given to settle
 */
export function printWarningLetter({ building, caseRow, unit, deadlineDays = 14 } = {}) {
  const today = new Date()
  const dateStr = today.toLocaleDateString('he-IL', { day: 'numeric', month: 'long', year: 'numeric' })
  const deadline = new Date(today.getTime() + deadlineDays * 86400000)
  const deadlineStr = deadline.toLocaleDateString('he-IL', { day: 'numeric', month: 'long', year: 'numeric' })

  const buildingName = building?.name || 'הבניין'
  const family = caseRow?.resident_name ? `משפחת ${caseRow.resident_name}` : 'דייר/ת נכבד/ה'
  const unitNo = caseRow?.unit_number || unit?.number || ''
  const debt = fmtILS(caseRow?.total_debt)
  const months = caseRow?.months_overdue || 1

  const html = `<!doctype html>
<html lang="he" dir="rtl">
<head>
<meta charset="utf-8">
<title>מכתב התראה - דירה ${esc(unitNo)}</title>
<style>
  @page { size: A4; margin: 2.5cm; }
  * { box-sizing: border-box; }
  body { font-family: 'Segoe UI', Arial, sans-serif; color: #111; line-height: 1.8; font-size: 15px; }
  .head { display:flex; justify-content:space-between; align-items:flex-start; border-bottom:2px solid #111; padding-bottom:12px; margin-bottom:28px; }
  .org { font-size:22px; font-weight:800; }
  .org small { display:block; font-size:13px; font-weight:400; color:#555; }
  .date { font-size:13px; color:#555; }
  .to { margin-bottom:22px; }
  .subject { font-weight:800; font-size:17px; text-decoration:underline; margin:22px 0; text-align:center; }
  .box { border:1px solid #bbb; border-radius:8px; padding:14px 18px; margin:18px 0; background:#faf7f2; }
  .box .row { display:flex; justify-content:space-between; padding:3px 0; }
  .box .total { font-weight:800; font-size:18px; border-top:1px solid #ccc; margin-top:6px; padding-top:8px; }
  .sign { margin-top:48px; }
  .muted { color:#555; font-size:13px; }
  @media screen { body { max-width: 800px; margin: 24px auto; padding: 0 20px; } .noprint { position:fixed; top:12px; left:12px; } }
  @media print { .noprint { display:none; } }
  button { font-family:inherit; font-size:14px; padding:8px 16px; border-radius:8px; border:1px solid #333; background:#111; color:#fff; cursor:pointer; }
</style>
</head>
<body>
  <div class="noprint"><button onclick="window.print()">הדפסה / שמירה כ-PDF</button></div>

  <div class="head">
    <div class="org">ועד הבית — ${esc(buildingName)}<small>ניהול באמצעות ועד1</small></div>
    <div class="date">${esc(dateStr)}</div>
  </div>

  <div class="to">
    לכבוד<br>
    <strong>${esc(family)}</strong>${unitNo ? `, דירה ${esc(unitNo)}` : ''}<br>
    בניין ${esc(buildingName)}
  </div>

  <div class="subject">הנדון: מכתב התראה — יתרת חוב דמי ועד בית</div>

  <p>
    הרינו לפנות אליכם בעניין יתרת חוב בגין דמי ועד בית, אשר טרם הוסדרה חרף פניות קודמות.
    להלן פירוט החוב הרשום על שמכם במערכת ועד הבית:
  </p>

  <div class="box">
    <div class="row"><span>דירה</span><span>${esc(unitNo || '-')}</span></div>
    <div class="row"><span>חודשים באיחור</span><span>${esc(months)}</span></div>
    <div class="row total"><span>סך החוב לתשלום</span><span>${esc(debt)}</span></div>
  </div>

  <p>
    הנכם נדרשים להסדיר את מלוא החוב עד ולא יאוחר מיום <strong>${esc(deadlineStr)}</strong>
    (${esc(deadlineDays)} ימים ממועד מכתב זה).
  </p>
  <p>
    ככל שהחוב לא יוסדר במועד, יראה ועד הבית עצמו חופשי לנקוט בכל האמצעים העומדים לרשותו על פי דין,
    לרבות העברת הטיפול לגורם משפטי לשם גביית החוב, בתוספת הוצאות וריבית כחוק.
  </p>
  <p class="muted">
    אם החוב כבר הוסדר או שנפלה אי-הבנה, נודה לפנייתכם לוועד הבית בהקדם ליישוב העניין.
  </p>

  <div class="sign">
    בכבוד רב,<br>
    <strong>ועד הבית — ${esc(buildingName)}</strong>
  </div>

  <script>window.addEventListener('load', function(){ setTimeout(function(){ try{ window.print(); }catch(e){} }, 300); });</script>
</body>
</html>`

  const w = window.open('', '_blank')
  if (!w) return false
  w.document.open()
  w.document.write(html)
  w.document.close()
  return true
}
