import React, { useEffect, useState } from "react";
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
 const [reduced, setReduced] = useState(() => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
 const [override, setOverride] = useState(null);
 useEffect(() => {
  const media = window.matchMedia("(prefers-reduced-motion: reduce)");
  const sync = () => { setReduced(media.matches); setOverride(null); };
  sync();
  media.addEventListener("change", sync);
  return () => media.removeEventListener("change", sync);
 }, []);
 const playing = override ?? !reduced;
 const labels = ({en: ["Play animation", "Pause animation"], es: ["Reproducir animación", "Pausar animación"], pt: ["Reproduzir animação", "Pausar animação"]})[lang] || ["Play animation", "Pause animation"];
 const [title, subtitle, cta] = copy[lang] || copy.en;
 return <section className="powerful cx-powerful-refresh" data-motion={playing ? "playing" : "paused"} aria-labelledby="cx-powerful-title">
  <div className="cx-powerful-inner">
   <h2 id="cx-powerful-title">{title}</h2>
   <p>{subtitle}</p>
   <div className="cx-powerful-rows">
    {[apps.slice(0, 8), apps.slice(8)].map((row, index) => (
     <div className="cx-powerful-row" key={index}>
      <div className="cx-powerful-rail">
       {[false, true].map((duplicate) => (
        <ul className="cx-powerful-grid" key={String(duplicate)} aria-hidden={duplicate ? true : undefined}>
         {row.map(([key, name]) => (
          <li key={key}><img src={logos[`./assets/integration-logos/${key}.webp`]} alt="" width="104" height="88" loading="eager" decoding="async"/><span>{name}</span></li>
         ))}
        </ul>
       ))}
      </div>
     </div>
    ))}
   </div>
   <div className="cx-powerful-motion-controls"><button type="button" className="cx-powerful-motion-toggle" onClick={() => setOverride(!playing)}>{playing ? "❚❚" : "▶"} {playing ? labels[1] : labels[0]}</button></div>
   <a className="cx-powerful-cta" href={href} onClick={trackCta?.("powerful_integrations",cta)}>{cta}<ArrowRight size={22} aria-hidden="true"/></a>
  </div>
 </section>;
}
