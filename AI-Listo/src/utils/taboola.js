const KEY = 'cortexa_taboola_click';
const CORTEXA_HOSTS = ['www.cortexaaicrm.com','cortexaaicrm.com'];
function validClick(value) {
  return typeof value === 'string' && /^[A-Za-z0-9_.~:+\/-]{1,512}$/.test(value) && value !== 'click_id' && !/^TEST_/i.test(value);
}
export function captureTaboolaClick() {
  try {
    if (!CORTEXA_HOSTS.includes(window.location.hostname)) return;
    const params = new URLSearchParams(window.location.search);
    // Support Taboola's default tblci as well as Cortexa's existing custom macro.
    const click = [params.get('taboola_click_id'),params.get('tblci')].find(validClick);
    if (click) localStorage.setItem(KEY, click);
  } catch { /* storage unavailable */ }
}
export function getTaboolaClick() {
  if (!CORTEXA_HOSTS.includes(window.location.hostname)) return undefined;
  captureTaboolaClick();
  try { const click=localStorage.getItem(KEY);return validClick(click)?click:undefined; } catch { return undefined; }
}
