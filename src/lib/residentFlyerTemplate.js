// The resident flyer's artwork, exported from its design file. The words between
// %% are filled per building by residentFlyer.js; everything else is fixed.

export const PORTRAIT = `<div dir="rtl" style="width: 1080px; height: 1528px; box-sizing: border-box; display: flex; flex-direction: column; background: #f3f6fc; font-family: 'Heebo', system-ui, sans-serif; color: #0f172a; overflow: hidden; position: relative">
  <div style="position: absolute; top: 16px; right: 28px; font-size: 18px; font-weight: 500; line-height: 1; color: #c7d7fe">בס"ד</div>

  <div style="background: #1e3a8a; padding: 52px 64px 40px; display: flex; flex-direction: column; gap: 26px">
    <div style="display: flex; align-items: center; justify-content: space-between; gap: 22px">
      <div style="display: flex; align-items: center; gap: 20px">
        <svg viewBox="0 0 64 64" width="88" height="88" role="img" aria-label="הלוגו של ועד1">
          <defs>
            <linearGradient id="v1res" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0" stop-color="#3b82f6"></stop>
              <stop offset="1" stop-color="#1e40af"></stop>
            </linearGradient>
          </defs>
          <rect width="64" height="64" rx="14" fill="url(#v1res)" stroke="#ffffff" stroke-opacity="0.35" stroke-width="1.5"></rect>
          <path d="M27 12h11v37h-11V22.5l-6.2 3.6v-6.9z" fill="#ffffff"></path>
          <rect x="18" y="49" width="27" height="4.5" rx="2" fill="#ffffff"></rect>
          <g fill="#2563eb">
            <rect x="29.5" y="17" width="2.6" height="3.2" rx=".6"></rect><rect x="33.4" y="17" width="2.6" height="3.2" rx=".6"></rect>
            <rect x="29.5" y="23" width="2.6" height="3.2" rx=".6"></rect><rect x="33.4" y="23" width="2.6" height="3.2" rx=".6"></rect>
            <rect x="29.5" y="29" width="2.6" height="3.2" rx=".6"></rect><rect x="33.4" y="29" width="2.6" height="3.2" rx=".6"></rect>
            <rect x="29.5" y="35" width="2.6" height="3.2" rx=".6"></rect><rect x="33.4" y="35" width="2.6" height="3.2" rx=".6"></rect>
            <rect x="30.6" y="42" width="4.3" height="7" rx="1"></rect>
          </g>
          <circle cx="47" cy="19" r="9" fill="#10b981" stroke="#ffffff" stroke-width="2.6"></circle>
          <path d="M43 19.2l2.8 2.8 5.3-5.6" fill="none" stroke="#ffffff" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"></path>
        </svg>
        <div style="font-size: 52px; font-weight: 900; color: #ffffff; line-height: 1">ועד1</div>
      </div>
      <div style="background: #ffffff; color: #1e3a8a; border-radius: 14px; padding: 10px 20px; font-size: 26px; font-weight: 800; line-height: 1.2">%%NAME%%</div>
    </div>

    <div style="display: flex; flex-direction: column; gap: 12px">
      <h1 style="margin: 0; font-size: 82px; font-weight: 900; line-height: 1.06; color: #ffffff">דיירים יקרים,<br>מעכשיו הכול דרך ועד1.</h1>
      <p style="margin: 0; font-size: 32px; font-weight: 500; line-height: 1.3; color: #dbe6ff">דיווח תקלות, הודעות הוועד ומידע על הדירה שלכם, באפליקציה אחת.</p>
    </div>
  </div>

  <div style="padding: 32px 64px 0; display: flex; gap: 36px; align-items: stretch">
    <div style="flex-grow: 1; display: flex; flex-direction: column; justify-content: center; gap: 22px">
      <div style="font-size: 30px; font-weight: 900; color: #1e3a8a; line-height: 1.2">מה עושים באפליקציה</div>
      <div style="display: flex; gap: 18px; align-items: center">
        <div style="flex-shrink: 0; width: 56px; height: 56px; border-radius: 16px; background: #e6eeff; color: #1d4ed8; display: flex; align-items: center; justify-content: center"><svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"></path></svg></div>
        <div style="display: flex; flex-direction: column; gap: 2px">
          <div style="font-size: 28px; font-weight: 800; line-height: 1.2">מדווחים על תקלה</div>
          <div style="font-size: 21px; line-height: 1.35; color: #475569">עם תמונה, ועוקבים עד שהיא מתוקנת.</div>
        </div>
      </div>
      <div style="display: flex; gap: 18px; align-items: center">
        <div style="flex-shrink: 0; width: 56px; height: 56px; border-radius: 16px; background: #e6eeff; color: #1d4ed8; display: flex; align-items: center; justify-content: center"><svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"></path><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"></path></svg></div>
        <div style="display: flex; flex-direction: column; gap: 2px">
          <div style="font-size: 28px; font-weight: 800; line-height: 1.2">מקבלים את הודעות הוועד</div>
          <div style="font-size: 21px; line-height: 1.35; color: #475569">הכול במקום אחד, בלי לחפש בקבוצה.</div>
        </div>
      </div>
      <div style="display: flex; gap: 18px; align-items: center">
        <div style="flex-shrink: 0; width: 56px; height: 56px; border-radius: 16px; background: #e6eeff; color: #1d4ed8; display: flex; align-items: center; justify-content: center"><svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"></path><path d="M14 2v4a2 2 0 0 0 2 2h4"></path><path d="M16 13H8"></path><path d="M16 17H8"></path></svg></div>
        <div style="display: flex; flex-direction: column; gap: 2px">
          <div style="font-size: 28px; font-weight: 800; line-height: 1.2">רואים את חשבון הדירה</div>
          <div style="font-size: 21px; line-height: 1.35; color: #475569">לצפייה בלבד. התשלום עצמו נשאר כרגיל.</div>
        </div>
      </div>
%%ROOM%%      <div style="display: flex; gap: 18px; align-items: center">
        <div style="flex-shrink: 0; width: 56px; height: 56px; border-radius: 16px; background: #e6eeff; color: #1d4ed8; display: flex; align-items: center; justify-content: center"><svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect width="18" height="18" x="3" y="4" rx="2"></rect><path d="M16 2v4"></path><path d="M8 2v4"></path><path d="M3 10h18"></path></svg></div>
        <div style="display: flex; flex-direction: column; gap: 2px">
          <div style="font-size: 28px; font-weight: 800; line-height: 1.2">מזמינים את חדר הדיירים</div>
          <div style="font-size: 21px; line-height: 1.35; color: #475569">בוחרים תאריך ושעה פנויים.</div>
        </div>
      </div>%%/ROOM%%
    </div>

    <div style="flex-shrink: 0; width: 380px; background: #ffffff; border: 3px solid #1e3a8a; border-radius: 28px; padding: 26px 24px; box-sizing: border-box; display: flex; flex-direction: column; align-items: center; gap: 14px">
      <div style="font-size: 34px; font-weight: 900; color: #1e3a8a; line-height: 1.15; text-align: center">סורקים ומצטרפים</div>
      <svg viewBox="%%QRBOX%%" width="320" height="320" shape-rendering="crispEdges" role="img" aria-label="קוד QR לקישור ההצטרפות של הבניין"><path d="%%QRPATH%%" fill="#0f172a"></path></svg>
      <div style="font-size: 20px; font-weight: 500; color: #475569; line-height: 1.3; text-align: center">או נכנסים מהטלפון לכתובת</div>
      <div dir="ltr" style="font-size: 19px; font-weight: 800; color: #0f172a; line-height: 1.1; white-space: nowrap">%%LINK%%</div>
    </div>
  </div>

  <div style="padding: 30px 64px 0; display: flex; flex-direction: column; gap: 14px">
    <div style="font-size: 30px; font-weight: 900; color: #1e3a8a; line-height: 1.2">איך מצטרפים, בדקה</div>
    <div style="display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 14px">
      <div style="background: #ffffff; border: 1px solid #dbe4f5; border-radius: 18px; padding: 16px 16px; display: flex; flex-direction: column; align-items: center; gap: 10px; text-align: center">
        <div style="width: 46px; height: 46px; border-radius: 23px; background: #047857; color: #ffffff; font-size: 25px; font-weight: 800; display: flex; align-items: center; justify-content: center">1</div>
        <div style="font-size: 22px; font-weight: 700; line-height: 1.25">סורקים את הקוד במצלמת הטלפון</div>
      </div>
      <div style="background: #ffffff; border: 1px solid #dbe4f5; border-radius: 18px; padding: 16px 16px; display: flex; flex-direction: column; align-items: center; gap: 10px; text-align: center">
        <div style="width: 46px; height: 46px; border-radius: 23px; background: #047857; color: #ffffff; font-size: 25px; font-weight: 800; display: flex; align-items: center; justify-content: center">2</div>
        <div style="font-size: 22px; font-weight: 700; line-height: 1.25">נכנסים עם חשבון גוגל</div>
      </div>
      <div style="background: #ffffff; border: 1px solid #dbe4f5; border-radius: 18px; padding: 16px 16px; display: flex; flex-direction: column; align-items: center; gap: 10px; text-align: center">
        <div style="width: 46px; height: 46px; border-radius: 23px; background: #047857; color: #ffffff; font-size: 25px; font-weight: 800; display: flex; align-items: center; justify-content: center">3</div>
        <div style="font-size: 22px; font-weight: 700; line-height: 1.25">בוחרים את הדירה שלכם</div>
      </div>
      <div style="background: #ffffff; border: 1px solid #dbe4f5; border-radius: 18px; padding: 16px 16px; display: flex; flex-direction: column; align-items: center; gap: 10px; text-align: center">
        <div style="width: 46px; height: 46px; border-radius: 23px; background: #047857; color: #ffffff; font-size: 25px; font-weight: 800; display: flex; align-items: center; justify-content: center">4</div>
        <div style="font-size: 22px; font-weight: 700; line-height: 1.25">הוועד מאשר, ואתם בפנים</div>
      </div>
    </div>
  </div>

  <div style="margin: 24px 64px 0; background: #fef3c7; border: 2px solid #f59e0b; border-radius: 16px; padding: 12px 22px; text-align: center; font-size: 25px; line-height: 1.35; font-weight: 800; color: #0f172a">מהיום מדווחים על תקלות באפליקציה. <span style="font-weight: 600">כך אף פנייה לא הולכת לאיבוד.</span></div>

  <div style="flex-grow: 1"></div>

  <div style="margin: 0 64px 36px; background: #047857; border-radius: 24px; padding: 22px 34px; display: flex; align-items: center; justify-content: space-between; gap: 24px">
    <div style="display: flex; align-items: center; gap: 18px">
      <div style="flex-shrink: 0; width: 60px; height: 60px; border-radius: 30px; background: #ffffff; color: #047857; display: flex; align-items: center; justify-content: center">
        <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z"></path></svg>
      </div>
      <div style="display: flex; flex-direction: column; gap: 2px">
        <div style="font-size: 24px; font-weight: 600; color: #d1fae5">צריכים עזרה בהצטרפות? וואטסאפ לוועד1</div>
        <div dir="ltr" style="font-size: 44px; font-weight: 900; color: #ffffff; line-height: 1.05; text-align: right">054-2070020</div>
      </div>
    </div>
    <div style="font-size: 26px; font-weight: 700; color: #ffffff; line-height: 1.25; text-align: left">בברכה,<br>ועד הבית</div>
  </div>
</div>`

export const LANDSCAPE = `<div dir="rtl" style="width: 1528px; height: 1080px; box-sizing: border-box; display: flex; flex-direction: column; background: #f3f6fc; font-family: 'Heebo', system-ui, sans-serif; color: #0f172a; overflow: hidden; position: relative">
  <div style="position: absolute; top: 14px; right: 28px; font-size: 18px; font-weight: 500; line-height: 1; color: #c7d7fe">בס"ד</div>

  <div style="background: #1e3a8a; padding: 40px 64px 30px; display: flex; flex-direction: column; gap: 18px">
    <div style="display: flex; align-items: center; justify-content: space-between; gap: 22px">
      <div style="display: flex; align-items: center; gap: 18px">
        <svg viewBox="0 0 64 64" width="76" height="76" role="img" aria-label="הלוגו של ועד1">
          <defs>
            <linearGradient id="v1land" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0" stop-color="#3b82f6"></stop>
              <stop offset="1" stop-color="#1e40af"></stop>
            </linearGradient>
          </defs>
          <rect width="64" height="64" rx="14" fill="url(#v1land)" stroke="#ffffff" stroke-opacity="0.35" stroke-width="1.5"></rect>
          <path d="M27 12h11v37h-11V22.5l-6.2 3.6v-6.9z" fill="#ffffff"></path>
          <rect x="18" y="49" width="27" height="4.5" rx="2" fill="#ffffff"></rect>
          <g fill="#2563eb">
            <rect x="29.5" y="17" width="2.6" height="3.2" rx=".6"></rect><rect x="33.4" y="17" width="2.6" height="3.2" rx=".6"></rect>
            <rect x="29.5" y="23" width="2.6" height="3.2" rx=".6"></rect><rect x="33.4" y="23" width="2.6" height="3.2" rx=".6"></rect>
            <rect x="29.5" y="29" width="2.6" height="3.2" rx=".6"></rect><rect x="33.4" y="29" width="2.6" height="3.2" rx=".6"></rect>
            <rect x="29.5" y="35" width="2.6" height="3.2" rx=".6"></rect><rect x="33.4" y="35" width="2.6" height="3.2" rx=".6"></rect>
            <rect x="30.6" y="42" width="4.3" height="7" rx="1"></rect>
          </g>
          <circle cx="47" cy="19" r="9" fill="#10b981" stroke="#ffffff" stroke-width="2.6"></circle>
          <path d="M43 19.2l2.8 2.8 5.3-5.6" fill="none" stroke="#ffffff" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"></path>
        </svg>
        <div style="font-size: 46px; font-weight: 900; color: #ffffff; line-height: 1">ועד1</div>
      </div>
      <div style="background: #ffffff; color: #1e3a8a; border-radius: 14px; padding: 8px 20px; font-size: 26px; font-weight: 800; line-height: 1.2">%%NAME%%</div>
    </div>

    <div style="display: flex; flex-direction: column; gap: 8px">
      <h1 style="margin: 0; font-size: 70px; font-weight: 900; line-height: 1.08; color: #ffffff">דיירים יקרים, מעכשיו הכול דרך ועד1.</h1>
      <p style="margin: 0; font-size: 29px; font-weight: 500; line-height: 1.3; color: #dbe6ff">דיווח תקלות, הודעות הוועד ומידע על הדירה שלכם, באפליקציה אחת.</p>
    </div>
  </div>

  <div style="padding: 26px 64px 0; display: flex; gap: 32px; align-items: stretch">
    <div style="flex-grow: 1; flex-basis: 0; display: flex; flex-direction: column; justify-content: center; gap: 18px">
      <div style="font-size: 29px; font-weight: 900; color: #1e3a8a; line-height: 1.2">מה עושים באפליקציה</div>
      <div style="display: flex; gap: 16px; align-items: center">
        <div style="flex-shrink: 0; width: 54px; height: 54px; border-radius: 16px; background: #e6eeff; color: #1d4ed8; display: flex; align-items: center; justify-content: center"><svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"></path></svg></div>
        <div style="display: flex; flex-direction: column; gap: 2px">
          <div style="font-size: 27px; font-weight: 800; line-height: 1.2">מדווחים על תקלה</div>
          <div style="font-size: 20px; line-height: 1.35; color: #475569">עם תמונה, ועוקבים עד שהיא מתוקנת.</div>
        </div>
      </div>
      <div style="display: flex; gap: 16px; align-items: center">
        <div style="flex-shrink: 0; width: 54px; height: 54px; border-radius: 16px; background: #e6eeff; color: #1d4ed8; display: flex; align-items: center; justify-content: center"><svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"></path><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"></path></svg></div>
        <div style="display: flex; flex-direction: column; gap: 2px">
          <div style="font-size: 27px; font-weight: 800; line-height: 1.2">מקבלים את הודעות הוועד</div>
          <div style="font-size: 20px; line-height: 1.35; color: #475569">הכול במקום אחד, בלי לחפש בקבוצה.</div>
        </div>
      </div>
      <div style="display: flex; gap: 16px; align-items: center">
        <div style="flex-shrink: 0; width: 54px; height: 54px; border-radius: 16px; background: #e6eeff; color: #1d4ed8; display: flex; align-items: center; justify-content: center"><svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"></path><path d="M14 2v4a2 2 0 0 0 2 2h4"></path><path d="M16 13H8"></path><path d="M16 17H8"></path></svg></div>
        <div style="display: flex; flex-direction: column; gap: 2px">
          <div style="font-size: 27px; font-weight: 800; line-height: 1.2">רואים את חשבון הדירה</div>
          <div style="font-size: 20px; line-height: 1.35; color: #475569">לצפייה בלבד. התשלום עצמו נשאר כרגיל.</div>
        </div>
      </div>
%%ROOM%%      <div style="display: flex; gap: 16px; align-items: center">
        <div style="flex-shrink: 0; width: 54px; height: 54px; border-radius: 16px; background: #e6eeff; color: #1d4ed8; display: flex; align-items: center; justify-content: center"><svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect width="18" height="18" x="3" y="4" rx="2"></rect><path d="M16 2v4"></path><path d="M8 2v4"></path><path d="M3 10h18"></path></svg></div>
        <div style="display: flex; flex-direction: column; gap: 2px">
          <div style="font-size: 27px; font-weight: 800; line-height: 1.2">מזמינים את חדר הדיירים</div>
          <div style="font-size: 20px; line-height: 1.35; color: #475569">בוחרים תאריך ושעה פנויים.</div>
        </div>
      </div>%%/ROOM%%
    </div>

    <div style="flex-shrink: 0; width: 430px; display: flex; flex-direction: column; justify-content: center; gap: 12px">
      <div style="font-size: 29px; font-weight: 900; color: #1e3a8a; line-height: 1.2">איך מצטרפים, בדקה</div>
      <div style="background: #ffffff; border: 1px solid #dbe4f5; border-radius: 16px; padding: 12px 16px; display: flex; align-items: center; gap: 14px">
        <div style="flex-shrink: 0; width: 44px; height: 44px; border-radius: 22px; background: #047857; color: #ffffff; font-size: 24px; font-weight: 800; display: flex; align-items: center; justify-content: center">1</div>
        <div style="font-size: 21px; font-weight: 700; line-height: 1.25">סורקים את הקוד במצלמת הטלפון</div>
      </div>
      <div style="background: #ffffff; border: 1px solid #dbe4f5; border-radius: 16px; padding: 12px 16px; display: flex; align-items: center; gap: 14px">
        <div style="flex-shrink: 0; width: 44px; height: 44px; border-radius: 22px; background: #047857; color: #ffffff; font-size: 24px; font-weight: 800; display: flex; align-items: center; justify-content: center">2</div>
        <div style="font-size: 21px; font-weight: 700; line-height: 1.25">נכנסים עם חשבון גוגל</div>
      </div>
      <div style="background: #ffffff; border: 1px solid #dbe4f5; border-radius: 16px; padding: 12px 16px; display: flex; align-items: center; gap: 14px">
        <div style="flex-shrink: 0; width: 44px; height: 44px; border-radius: 22px; background: #047857; color: #ffffff; font-size: 24px; font-weight: 800; display: flex; align-items: center; justify-content: center">3</div>
        <div style="font-size: 21px; font-weight: 700; line-height: 1.25">בוחרים את הדירה שלכם</div>
      </div>
      <div style="background: #ffffff; border: 1px solid #dbe4f5; border-radius: 16px; padding: 12px 16px; display: flex; align-items: center; gap: 14px">
        <div style="flex-shrink: 0; width: 44px; height: 44px; border-radius: 22px; background: #047857; color: #ffffff; font-size: 24px; font-weight: 800; display: flex; align-items: center; justify-content: center">4</div>
        <div style="font-size: 21px; font-weight: 700; line-height: 1.25">הוועד מאשר, ואתם בפנים</div>
      </div>
    </div>

    <div style="flex-shrink: 0; width: 360px; background: #ffffff; border: 3px solid #1e3a8a; border-radius: 28px; padding: 22px 20px; box-sizing: border-box; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 10px">
      <div style="font-size: 32px; font-weight: 900; color: #1e3a8a; line-height: 1.15; text-align: center">סורקים ומצטרפים</div>
      <svg viewBox="%%QRBOX%%" width="290" height="290" shape-rendering="crispEdges" role="img" aria-label="קוד QR לקישור ההצטרפות של הבניין"><path d="%%QRPATH%%" fill="#0f172a"></path></svg>
      <div style="font-size: 19px; font-weight: 500; color: #475569; line-height: 1.3; text-align: center">או נכנסים מהטלפון לכתובת</div>
      <div dir="ltr" style="font-size: 19px; font-weight: 800; color: #0f172a; line-height: 1.1; white-space: nowrap">%%LINK%%</div>
    </div>
  </div>

  <div style="flex-grow: 1"></div>

  <div style="margin: 0 64px 30px; display: flex; gap: 20px; align-items: stretch">
    <div style="flex-grow: 1; flex-basis: 0; background: #fef3c7; border: 2px solid #f59e0b; border-radius: 20px; padding: 14px 24px; display: flex; flex-direction: column; justify-content: center; font-size: 25px; line-height: 1.35; font-weight: 800; color: #0f172a">מהיום מדווחים על תקלות באפליקציה.<span style="font-weight: 600">כך אף פנייה לא הולכת לאיבוד.</span></div>
    <div style="flex-shrink: 0; background: #047857; border-radius: 20px; padding: 16px 28px; display: flex; align-items: center; gap: 28px">
      <div style="display: flex; align-items: center; gap: 16px">
        <div style="flex-shrink: 0; width: 56px; height: 56px; border-radius: 28px; background: #ffffff; color: #047857; display: flex; align-items: center; justify-content: center">
          <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z"></path></svg>
        </div>
        <div style="display: flex; flex-direction: column; gap: 2px">
          <div style="font-size: 22px; font-weight: 600; color: #d1fae5">צריכים עזרה בהצטרפות? וואטסאפ לוועד1</div>
          <div dir="ltr" style="font-size: 40px; font-weight: 900; color: #ffffff; line-height: 1.05; text-align: right">054-2070020</div>
        </div>
      </div>
      <div style="font-size: 24px; font-weight: 700; color: #ffffff; line-height: 1.25; text-align: left">בברכה,<br>ועד הבית</div>
    </div>
  </div>
</div>`
