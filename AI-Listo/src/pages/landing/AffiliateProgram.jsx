import { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X, User, Mail, Sparkles, CheckCircle2, CalendarCheck, ArrowRight, ThumbsUp, Play, Download, Copy } from 'lucide-react';
import { submitContactForm } from '../../api/contact';
import banner from './assets/affiliate-banner.png';
import './AffiliateProgram.css';

export default function AffiliateProgram({ locale = '' }) {
  const dialog = useRef(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [copied, setCopied] = useState(false);
  const language = locale.startsWith('/es') ? 'es' : locale.startsWith('/pt') ? 'pt' : 'en';
  const label = { en: 'Affiliate Program', es: 'Programa de afiliados', pt: 'Programa de afiliados' }[language];
  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    setBusy(true); setStatus('');
    try {
      const result = await submitContactForm({ name: String(data.get('name')).trim(), email: String(data.get('email')).trim(), topic: 'Affiliate Program Application', message: `Website or social profile: ${data.get('profile') || 'Not provided'}\n\nPromotion plan:\n${String(data.get('promotion')).trim()}`, hp: data.get('hp'), language, pagePath: window.location.pathname });
      if (result.ok && result.data?.success === true) { form.reset(); setStatus('Application submitted. Our team will contact you about next steps.'); }
      else setStatus(result.status === 429 ? 'Too many requests. Please try again later.' : result.status === 502 ? 'Your application may have been saved, but email delivery failed. Please contact support before resubmitting.' : 'Unable to confirm submission. Please check your details or contact support.');
    } catch { setStatus('Unable to confirm submission. Please contact support.'); }
    finally { setBusy(false); }
  }
  async function copyCaption() {
    try { await navigator.clipboard.writeText('See how Cortexa AI responds to inquiries, qualifies leads and helps book appointments. Try the interactive demo: https://www.cortexaaicrm.com/crm-demo'); setCopied(true); }
    catch { setCopied(false); setStatus('Clipboard unavailable. You can copy the demo URL: https://www.cortexaaicrm.com/crm-demo'); }
  }
  return <><button type="button" className="cx-affiliate-footer-link" onClick={() => dialog.current?.showModal()}>{label}</button>{typeof document !== 'undefined' && createPortal(<dialog ref={dialog} className="cx-affiliate-dialog" aria-label="Affiliate Program" onClick={e => { if (e.target === e.currentTarget) { const r = e.currentTarget.getBoundingClientRect(); if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) e.currentTarget.close(); } }}>
    <button className="cx-aff-close" type="button" aria-label="Close affiliate program" onClick={() => dialog.current.close()}><X size={22}/></button>
    <section className="cx-aff-hero"><div><h2>Turn your audience into paid referrals</h2><p>Show business owners how Cortexa takes a lead from first inquiry to booked appointment. Earn a one-time CPA payout for each qualifying referral. We’ll discuss rates and terms with you directly.</p></div>
    <form className="cx-aff-form" onSubmit={submit}><h3>Apply to promote Cortexa</h3><div className="cx-aff-fields"><label>Name<input name="name" required maxLength={120} autoComplete="name"/></label><label>Email<input name="email" type="email" required maxLength={254} autoComplete="email"/></label></div><label>Website or social profile (optional)<input name="profile" maxLength={500}/></label><label>How would you promote Cortexa?<textarea name="promotion" required maxLength={4000} rows={4}/></label><div hidden><input name="hp" tabIndex={-1} autoComplete="off"/></div><button className="cx-aff-primary" disabled={busy}>{busy ? 'Submitting…' : 'Submit application'}</button><div role="status">{status}</div></form></section>
    <section className="cx-aff-section"><h2>Watch the AI agent <em>take a lead</em> from inquiry to appointment</h2><div className="cx-aff-flow"><div className="cx-aff-lead"><User/><div><strong>New lead</strong><p>Jamie R.<br/>“Do you have availability this week?”</p></div></div>{[[Mail,'New inquiry'],[Sparkles,'AI replies'],[CheckCircle2,'Lead qualified'],[CalendarCheck,'Appointment booked']].map(([Icon,title],i)=><div className="cx-aff-step-wrap" key={title}><ArrowRight className="cx-aff-arrow"/><div className={'cx-aff-step '+(i===3?'cx-aff-green':'')}><Icon/><strong>{title}</strong></div></div>)}</div><a className="cx-aff-primary cx-aff-demo" href="/crm-demo">Try the demo</a></section>
    <section className="cx-aff-section"><h2>Start with the audience you already have</h2><div className="cx-aff-channels"><article><ThumbsUp/><div><h3>Social media</h3><p>Post a short clip of the AI replying to a new lead. Invite people to try the demo through your referral link.</p></div></article><article><Play/><div><h3>YouTube</h3><p>Walk viewers through the full workflow, from the first message to the booked appointment. Put your referral link in the description.</p></div></article></div></section>
    <section className="cx-aff-section"><h2>Affiliate starter kit</h2><p>Once approved, you’ll get your own tracking link to share with the banner or your content.</p><div className="cx-aff-kit"><img src={banner} alt="Cortexa — AI that moves leads through your pipeline"/><div><a className="cx-aff-primary" href={banner} download="cortexa-affiliate-banner.png"><Download/>Download banner</a><button type="button" className="cx-aff-outline" onClick={copyCaption}><Copy/>{copied?'Caption copied':'Copy sample caption'}</button></div></div></section>
  </dialog>,document.body)}</>;
}
