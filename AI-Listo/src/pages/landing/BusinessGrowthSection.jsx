import React from "react";
import "./BusinessGrowthSection.css";
const copy = {
  en: {
    title: "How does Cortexa Agentic CRM help my", highlight: "small business grow?",
    left: ["Cortexa Agentic CRM offers solutions for businesses of all sizes, from startups and small businesses to large global enterprises. Our headless toolkit is flexible and scalable. You can start with the tools you need for sales, service, commerce, or marketing, then easily add features as your business grows. That way, you pay only for what you use and get an AI and CRM platform that can grow with your business.", "Cortexa Agentic CRM Starter helps you get off to a strong start with connected workspaces for sales, service, and marketing, built for small businesses. Setup is simple, so you can start building customer relationships right away and manage your work from one place."],
    right: "Agentic AI refers to an advanced, highly intelligent system that can act autonomously to achieve a specific goal with minimal human intervention. Traditional AI typically generates content or analyzes data. Agentic AI can also reason, plan, multitask, and take action to complete tasks.",
    intro: "At Cortexa, we combine agentic AI technology with our CRM to do the following:",
    items: [["Automate", "complex workflows, such as qualifying leads and resolving customer service cases."], ["Predict", "business outcomes, such as which deals are most likely to close."], ["Personalize", "every customer interaction across marketing, sales, and service channels."]]
  },
  es: {
    title: "¿Cómo ayuda Cortexa Agentic CRM a", highlight: "crecer a mi pequeña empresa?",
    left: ["Cortexa Agentic CRM ofrece soluciones para empresas de todos los tamaños, desde startups y pequeñas empresas hasta grandes corporaciones globales. Nuestro conjunto de herramientas headless es flexible y escalable. Puedes empezar con las herramientas de ventas, servicio, comercio o marketing que necesites y añadir funciones a medida que crece tu negocio. Así pagas solo por lo que usas y obtienes una plataforma de IA y CRM que crece contigo.", "Cortexa Agentic CRM Starter te ayuda a empezar con espacios de trabajo conectados para ventas, servicio y marketing, diseñados para pequeñas empresas. La configuración es sencilla, para que puedas construir relaciones con tus clientes y gestionar tu trabajo desde un solo lugar."],
    right: "La IA agéntica es un sistema avanzado e inteligente que puede actuar de forma autónoma para alcanzar un objetivo con mínima intervención humana. La IA tradicional suele generar contenido o analizar datos. La IA agéntica también puede razonar, planificar, realizar varias tareas y actuar para completarlas.",
    intro: "En Cortexa combinamos la tecnología de IA agéntica con nuestro CRM para:",
    items: [["Automatizar", "flujos complejos, como calificar leads y resolver casos de atención al cliente."], ["Predecir", "resultados comerciales, como qué oportunidades tienen más probabilidades de cerrarse."], ["Personalizar", "cada interacción con clientes en los canales de marketing, ventas y servicio."]]
  },
  pt: {
    title: "Como o Cortexa Agentic CRM ajuda", highlight: "minha pequena empresa a crescer?",
    left: ["O Cortexa Agentic CRM oferece soluções para empresas de todos os tamanhos, de startups e pequenas empresas a grandes organizações globais. Nosso conjunto de ferramentas headless é flexível e escalável. Comece com as ferramentas de vendas, atendimento, comércio ou marketing de que precisa e adicione recursos conforme sua empresa cresce. Assim, você paga apenas pelo que usa e conta com uma plataforma de IA e CRM que cresce com seu negócio.", "O Cortexa Agentic CRM Starter ajuda você a começar com espaços de trabalho conectados para vendas, atendimento e marketing, criados para pequenas empresas. A configuração é simples, permitindo construir relacionamentos com clientes e gerenciar seu trabalho em um só lugar."],
    right: "A IA agêntica é um sistema avançado e inteligente capaz de agir autonomamente para atingir um objetivo com mínima intervenção humana. A IA tradicional normalmente gera conteúdo ou analisa dados. A IA agêntica também pode raciocinar, planejar, executar várias tarefas e agir para concluí-las.",
    intro: "Na Cortexa, combinamos a tecnologia de IA agêntica com nosso CRM para:",
    items: [["Automatizar", "fluxos complexos, como qualificar leads e resolver casos de atendimento."], ["Prever", "resultados comerciais, como quais negócios têm maior chance de fechamento."], ["Personalizar", "cada interação com clientes nos canais de marketing, vendas e atendimento."]]
  }
};
export default function BusinessGrowthSection({ lang }) {
  const t = copy[lang] || copy.en;
  return <section className="cx-business-growth" aria-labelledby="cx-business-growth-title">
    <h2 id="cx-business-growth-title">{t.title} <span>{t.highlight}</span></h2>
    <div className="cx-business-growth-grid">
      <div>{t.left.map(p => <p key={p}>{p}</p>)}</div>
      <div><p>{t.right}</p><p>{t.intro}</p><ul>{t.items.map(([label, description]) => <li key={label}><strong>{label}</strong> {description}</li>)}</ul></div>
    </div>
  </section>;
}
