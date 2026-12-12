const KEY = 'cortexa_taboola_click';
export function captureTaboolaClick() {
  try {
    if (!['www.cortexaaicrm.com','cortexaaicrm.com'].includes(window.location.hostname)) return;
    const click = new URLSearchParams(window.location.search).get('taboola_click_id');
    if (click && /^[A-Za-z0-9_.~:+\/-]{1,512}$/.test(click) && click !== 'click_id') localStorage.setItem(KEY, click);
  } catch { /* storage unavailable */ }
}
export function getTaboolaClick() {
  if (!['www.cortexaaicrm.com','cortexaaicrm.com'].includes(window.location.hostname)) return undefined;
  captureTaboolaClick();
  try { return localStorage.getItem(KEY) || undefined; } catch { return undefined; }
}
