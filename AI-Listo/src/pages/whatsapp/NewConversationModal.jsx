import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { Search, X, MessageCircle, ChevronDown } from 'lucide-react';
import apiClient from '../../api/apiClient';
import { whatsappService } from './services/whatsapp.service';
import './NewConversationModal.css';

export default function NewConversationModal({ conversations, onClose, onSent }) {
  const { t } = useTranslation();
  const tr = (key, fallback) => t(`newConversation.${key}`, { defaultValue: fallback });
  const [to, setTo] = useState('');
  const [message, setMessage] = useState('');
  const [contacts, setContacts] = useState([]);
  const [searchError, setSearchError] = useState(false);
  const [showResults, setShowResults] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [templateNotice, setTemplateNotice] = useState(false);
  const lock = useRef(false);
  const dialog = useRef(null);
  const phone = to.trim().replace(/[\s().-]/g, '');
  const valid = /^\+?[1-9]\d{6,14}$/.test(phone);
  useEffect(() => {
    let active = true;
    apiClient.request('/contacts', { method: 'GET' }).then(res => {
      const rows = res?.data || res;
      if (active) setContacts(Array.isArray(rows) ? rows : []);
    }).catch(() => { if (active) setSearchError(true); });
    return () => { active = false; };
  }, []);
  useEffect(() => {
    const previous = document.activeElement;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    dialog.current?.querySelector('input')?.focus();
    const key = e => {
      if (e.key === 'Escape' && !lock.current) onClose();
      if (e.key === 'Tab') {
        const nodes = [...(dialog.current?.querySelectorAll('button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled)') || [])];
        if (!nodes.length) return;
        if (e.shiftKey && document.activeElement === nodes[0]) { e.preventDefault(); nodes.at(-1).focus(); }
        else if (!e.shiftKey && document.activeElement === nodes.at(-1)) { e.preventDefault(); nodes[0].focus(); }
      }
    };
    document.addEventListener('keydown', key);
    return () => { document.removeEventListener('keydown', key); document.body.style.overflow = overflow; previous?.focus(); };
  }, []);
  const rows = [...contacts, ...(conversations || [])].map(c => ({ name: c.name || c.full_name || c.displayName || '', phone: c.phone || c.contact_phone || '' })).filter(c => c.phone);
  const matches = rows.filter((c,i) => rows.findIndex(r => r.phone === c.phone) === i).filter(c => `${c.name} ${c.phone}`.toLowerCase().includes(to.toLowerCase())).slice(0,6);
  async function submit(e) {
    e.preventDefault();
    if (!valid || !message.trim() || lock.current) return;
    lock.current = true; setBusy(true); setError('');
    try { await whatsappService.sendMessage(phone.replace(/^\+/, ''), message.trim()); }
    catch (err) { setError(err?.details?.message || err?.message || tr('failed','Unable to send message.')); lock.current = false; setBusy(false); return; }
    onClose();
    await onSent(phone);
  }
  return createPortal(<div className="cv-new-overlay" onMouseDown={e => { if (e.target === e.currentTarget && !busy) onClose(); }}>
    <section ref={dialog} className="cv-new-modal" role="dialog" aria-modal="true" aria-labelledby="cv-new-title">
      <header><h2 id="cv-new-title">{tr('title','New Conversation')}</h2><button type="button" aria-label={tr('close','Close')} disabled={busy} onClick={onClose}><X size={22}/></button></header>
      <form onSubmit={submit}>
        <label htmlFor="cv-new-to">{tr('to','To')}</label>
        <div className="cv-new-search"><Search size={17}/><input id="cv-new-to" value={to} disabled={busy} onFocus={() => setShowResults(true)} onChange={e => {setTo(e.target.value);setShowResults(true);}} placeholder={tr('search','Search contacts or enter a phone number')} autoComplete="off"/></div>
        {showResults && to.trim() && !valid && matches.length > 0 && <div className="cv-new-results">{matches.map(c => <button type="button" key={c.phone} onClick={() => {setTo(c.phone);setShowResults(false);}}>{c.name} <small>{c.phone}</small></button>)}</div>}
        {searchError && <small>{tr('searchError','Contact search unavailable. Enter a phone number directly.')}</small>}
        <label htmlFor="cv-new-channel">{tr('channel','Channel')}</label>
        <div className="cv-new-channel"><MessageCircle size={21}/><select id="cv-new-channel" defaultValue="whatsapp" disabled={busy}><option value="whatsapp">WhatsApp</option></select><ChevronDown size={17}/></div>
        <label htmlFor="cv-new-message">{tr('message','Message')}</label>
        <textarea id="cv-new-message" value={message} disabled={busy} onChange={e => setMessage(e.target.value)} placeholder={tr('placeholder','Write a message...')} rows={4}/>
        <button className="cv-new-template" type="button" onClick={() => setTemplateNotice(v => !v)}>{tr('template','Choose a WhatsApp template')}</button>
        {templateNotice && <p role="status" className="cv-new-notice">{tr('templateUnavailable','WhatsApp templates are not available through the current QR connection. You can write a message above.')}</p>}
        {error && <p role="alert" className="cv-new-error">{error}</p>}
        <footer><button type="button" disabled={busy} onClick={onClose}>{tr('cancel','Cancel')}</button><button type="submit" disabled={busy || !valid || !message.trim()}>{busy ? tr('sending','Sending...') : tr('send','Send Message')}</button></footer>
      </form>
    </section>
  </div>, document.body);
}
