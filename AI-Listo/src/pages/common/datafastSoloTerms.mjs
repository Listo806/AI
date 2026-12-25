// Commercial terms for the direct-paid Datafast Solo card checkout only.
// No changes to Ecuador ES, other offers, refund rights, or payment processing.
export const DATAFAST_SOLO_TERMS_QUERY = 'offer=datafast-solo';

const COPY = {
  en: {
    notice: 'Purchasing the direct-paid Solo plan by Datafast card payment for USD 157.00 per month? The specific checkout terms below supersede the introductory-price, trial and recurring-billing clauses for that offer only.',
    link: 'View Datafast Solo card checkout terms',
    scope: 'These specific provisions apply only to the direct-paid Datafast Solo card checkout. They replace Sections 5–7 for this offer; all other applicable general terms, including the Refund & Cancellation Policy, remain in effect.',
    sections: [
      {title:'5. DIRECT-PAID SOLO CARD OFFER', blocks:[
        {type:'paragraph',text:'The monthly Solo offer is USD 157.00 for one user and one workspace. Payment is charged when you authorize the card transaction and the payment is confirmed.'},
        {type:'paragraph',text:'The total for the selected billing period is disclosed at checkout before you authorize payment. Other billing periods are available only if separately offered and confirmed at checkout.'}
      ]},
      {title:'6. PAYMENT AND ACTIVATION', blocks:[
        {type:'paragraph',text:'This direct-paid offer does not include an introductory activation charge or a 14-day introductory trial. The price for the selected paid period is due immediately at checkout.'},
        {type:'paragraph',text:'Access is activated after successful payment verification and completion of the applicable account requirements. A pending or unverified payment does not activate access.'}
      ]},
      {title:'7. BILLING AND RENEWAL', blocks:[
        {type:'paragraph',text:'This payment covers the selected billing period. This checkout does not authorize automatic recurring card charges. Any future recurring payment arrangement must be separately disclosed and authorized.'},
        {type:'paragraph',text:'The applicable Refund & Cancellation Policy and the customer’s applicable rights remain unchanged.'}
      ]}
    ]
  },
  es: {
    notice:'¿Vas a adquirir el plan Solo de pago directo con tarjeta mediante Datafast por USD 157,00 al mes? Las condiciones específicas del checkout sustituyen las cláusulas de precio introductorio, prueba y facturación recurrente únicamente para esta oferta.',
    link:'Ver las condiciones del checkout Solo con tarjeta Datafast',
    scope:'Estas disposiciones específicas se aplican únicamente al checkout del plan Solo de pago directo con tarjeta mediante Datafast. Sustituyen las secciones 5 a 7 para esta oferta; las demás condiciones generales aplicables, incluida la Política de Reembolsos y Cancelación, siguen vigentes.',
    sections:[
      {title:'5. OFERTA SOLO DE PAGO DIRECTO CON TARJETA',blocks:[
        {type:'paragraph',text:'La oferta mensual Solo cuesta USD 157,00 para un usuario y un espacio de trabajo. El pago se cobra cuando autorizas la transacción con tarjeta y se confirma el pago.'},
        {type:'paragraph',text:'El importe total del período de facturación seleccionado se informa en el checkout antes de autorizar el pago. Otros períodos de facturación solo están disponibles si se ofrecen y se confirman por separado en el checkout.'}
      ]},
      {title:'6. PAGO Y ACTIVACIÓN',blocks:[
        {type:'paragraph',text:'Esta oferta de pago directo no incluye un cargo introductorio de activación ni un período de prueba introductorio de 14 días. El precio del período seleccionado se cobra de inmediato en el checkout.'},
        {type:'paragraph',text:'El acceso se activa después de verificar el pago correctamente y cumplir los requisitos de la cuenta aplicables. Un pago pendiente o no verificado no activa el acceso.'}
      ]},
      {title:'7. FACTURACIÓN Y RENOVACIÓN',blocks:[
        {type:'paragraph',text:'Este pago cubre el período de facturación seleccionado. Este checkout no autoriza cargos recurrentes automáticos a la tarjeta. Cualquier acuerdo futuro de pago recurrente deberá informarse y autorizarse por separado.'},
        {type:'paragraph',text:'La Política de Reembolsos y Cancelación aplicable y los derechos aplicables del cliente no cambian.'}
      ]}
    ]
  },
  pt: {
    notice:'Vai adquirir o plano Solo com pagamento direto por cartão via Datafast por USD 157,00 ao mês? Os termos específicos do checkout substituem as cláusulas de preço introdutório, teste e faturamento recorrente somente para essa oferta.',
    link:'Ver os termos do checkout Solo com cartão Datafast',
    scope:'Estas disposições específicas aplicam-se somente ao checkout do plano Solo com pagamento direto por cartão via Datafast. Substituem as seções 5 a 7 para essa oferta; os demais termos gerais aplicáveis, incluindo a Política de Reembolso e Cancelamento, permanecem em vigor.',
    sections:[
      {title:'5. OFERTA SOLO COM PAGAMENTO DIRETO POR CARTÃO',blocks:[
        {type:'paragraph',text:'A oferta mensal Solo custa USD 157,00 para um usuário e um espaço de trabalho. O valor é cobrado quando você autoriza a transação com cartão e o pagamento é confirmado.'},
        {type:'paragraph',text:'O valor total do período de faturamento selecionado é informado no checkout antes de autorizar o pagamento. Outros períodos de faturamento só estão disponíveis se forem ofertados e confirmados separadamente no checkout.'}
      ]},
      {title:'6. PAGAMENTO E ATIVAÇÃO',blocks:[
        {type:'paragraph',text:'Esta oferta de pagamento direto não tem taxa introdutória de ativação nem período introdutório de teste de 14 dias. O preço do período selecionado é devido imediatamente no checkout.'},
        {type:'paragraph',text:'O acesso é ativado após a verificação bem-sucedida do pagamento e o cumprimento dos requisitos aplicáveis da conta. Um pagamento pendente ou não verificado não ativa o acesso.'}
      ]},
      {title:'7. FATURAMENTO E RENOVAÇÃO',blocks:[
        {type:'paragraph',text:'Este pagamento cobre o período de faturamento selecionado. Este checkout não autoriza cobranças recorrentes automáticas no cartão. Qualquer acordo futuro de pagamento recorrente deverá ser informado e autorizado separadamente.'},
        {type:'paragraph',text:'A Política de Reembolso e Cancelamento aplicável e os direitos aplicáveis do cliente permanecem inalterados.'}
      ]}
    ]
  }
};

export function datafastSoloTermsHref(termsPath) {
  if(!/^\/(?:es\/|pt\/)?terms\/?$/.test(termsPath)) return termsPath;
  return termsPath + '?' + DATAFAST_SOLO_TERMS_QUERY;
}
export function datafastSoloTermsContext(pathname, search='') {
  // Deliberately reject /es-ec, /e-commerce, and every other public path.
  const m=/^\/(?:(es|pt)\/)?terms\/?$/.exec(pathname);
  if(!m) return null;
  const lang=m[1]||'en';
  const p=new URLSearchParams(search);
  const selected=p.getAll('offer');
  const scoped=selected.length===1&&selected[0]==='datafast-solo';
  return {lang, scoped, copy:COPY[lang], href:datafastSoloTermsHref(pathname)};
}
export function directPaidTermsSections(sections, context) {
  if(!context?.scoped) return sections;
  const replacements=new Map(context.copy.sections.map(s=>[Number.parseInt(s.title,10),s]));
  return sections.map(s=>replacements.get(Number.parseInt(s.title,10))||s);
}
