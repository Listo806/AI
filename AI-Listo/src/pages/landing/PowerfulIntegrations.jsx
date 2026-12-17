import React from "react";
import { ArrowRight } from "lucide-react";
import "./PowerfulIntegrations.css";
const logos = import.meta.glob("./assets/integration-logos/*.webp", { eager: true, query: "?url", import: "default" });
const apps = [["whatsapp","WhatsApp"],["instagram","Instagram"],["gmail","Gmail"],["google-calendar","Google Calendar"],["slack","Slack"],["jira","Jira"],["hubspot","HubSpot"],["salesforce","Salesforce"],["zapier","Zapier"],["make","Make"],["clickup","ClickUp"],["trello","Trello"],["monday","Monday.com"],["calendly","Calendly"],["google-drive","Google Drive"],["dropbox","Dropbox"]];
const copy = {
 en: ["Works with tools you already use", "Bring your leads, messages, calendars, tasks, files, and workflows into Cortexa and keep your work connected in one place.", "See Integrations"],
 es: ["Funciona con las herramientas que ya usas", "Lleva tus leads, mensajes, calendarios, tareas, archivos y flujos de trabajo a Cortexa y mantén tu trabajo conectado en un solo lugar.", "Ver Integraciones"],
 pt: ["Funciona com as ferramentas que você já usa", "Traga seus leads, mensagens, calendários, tarefas, arquivos e fluxos de trabalho para o Cortexa e mantenha seu trabalho conectado em um só lugar.", "Ver Integrações"]
};
export default function PowerfulIntegrations({lang, href, trackCta}) {
 const [title, subtitle, cta] = copy[lang] || copy.en;
 return <section className="powerful cx-powerful-refresh" aria-labelledby="cx-powerful-title">
  <div className="cx-powerful-inner">
   <h2 id="cx-powerful-title">{title}</h2>
   <p>{subtitle}</p>
   <ul className="cx-powerful-grid">{apps.map(([key,name]) => <li key={key}><img src={logos[`./assets/integration-logos/${key}.webp`]} alt="" width="104" height="88" loading="lazy" decoding="async"/><span>{name}</span></li>)}</ul>
   <a className="cx-powerful-cta" href={href} onClick={trackCta?.("powerful_integrations",cta)}>{cta}<ArrowRight size={22} aria-hidden="true"/></a>
  </div>
 </section>;
}
