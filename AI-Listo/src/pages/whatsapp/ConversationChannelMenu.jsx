import React, { useEffect, useId, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Check, ChevronDown, MessageCircle, Monitor } from "lucide-react";
import "./ConversationChannelMenu.css";

const CHANNELS = [
  { id: "whatsapp", label: "WhatsApp", route: "/dashboard/whatsapp", Icon: MessageCircle },
  { id: "website", label: "Website & support", route: "/dashboard/website-conversations", Icon: Monitor },
];

export default function ConversationChannelMenu({ channel }) {
  const navigate = useNavigate();
  const id = useId();
  const root = useRef(null);
  const trigger = useRef(null);
  const items = useRef([]);
  const nextFocus = useRef(0);
  const [open, setOpen] = useState(false);
  const selected = Math.max(0, CHANNELS.findIndex(item => item.id === channel));
  const current = CHANNELS[selected];
  const CurrentIcon = current.Icon;

  useEffect(() => {
    if (!open) return;
    items.current[nextFocus.current]?.focus();
    function outside(event) {
      if (!root.current?.contains(event.target)) setOpen(false);
    }
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);

  function show(index = selected) {
    nextFocus.current = index;
    setOpen(true);
  }

  function close(restoreFocus = false) {
    setOpen(false);
    if (restoreFocus) trigger.current?.focus();
  }

  function select(item) {
    close(true);
    if (item.id !== channel) navigate(item.route);
  }

  function menuKey(event, index) {
    let next;
    if (event.key === "ArrowDown") next = (index + 1) % CHANNELS.length;
    else if (event.key === "ArrowUp") next = (index + CHANNELS.length - 1) % CHANNELS.length;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = CHANNELS.length - 1;
    else if (event.key === "Escape") {
      event.preventDefault();
      close(true);
      return;
    } else return;
    event.preventDefault();
    items.current[next]?.focus();
  }

  return (
    <div className="cv-channel-menu" ref={root} onBlur={event => {
      if (!event.currentTarget.contains(event.relatedTarget)) close();
    }}>
      <button ref={trigger} type="button" className="cv-channel-trigger"
        aria-label={`Conversation channel: ${current.label}`}
        aria-haspopup="menu" aria-expanded={open} aria-controls={open ? id : undefined}
        onClick={() => open ? close(true) : show()}
        onKeyDown={event => {
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            if (open) items.current[event.key === "ArrowDown" ? 0 : CHANNELS.length - 1]?.focus();
            else show(event.key === "ArrowDown" ? 0 : CHANNELS.length - 1);
          } else if (event.key === "Escape" && open) { event.preventDefault(); close(true); }
        }}>
        <CurrentIcon size={18} aria-hidden="true"/><span>{current.label}</span>
        <ChevronDown size={16} aria-hidden="true" className="cv-channel-chevron"/>
      </button>
      {open && <div className="cv-channel-options" role="menu" id={id} aria-label="Conversation channels">
        {CHANNELS.map((item, index) => {
          const Icon = item.Icon;
          return <button key={item.id} ref={node => { items.current[index] = node; }}
            type="button" role="menuitemradio" aria-checked={item.id === channel}
            tabIndex={-1} className="cv-channel-option" onKeyDown={event => menuKey(event, index)} onClick={() => select(item)}>
            <Icon size={18} aria-hidden="true"/><span>{item.label}</span>
            {item.id === channel && <Check size={17} className="cv-channel-check" aria-hidden="true"/>}
          </button>;
        })}
      </div>}
    </div>
  );
}
