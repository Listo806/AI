// Commercial terms for global Plan (EN/ES/PT). Ecuador keeps its existing terms.
// Historical helper names are retained for compatibility; public links are clean.
const COPY = {
  en: [
    {title:'5. PLAN AND PRICING',blocks:[
      {type:'paragraph',text:'The plan costs $157 USD per month and includes one workspace and one user. Each additional workspace costs $67 USD per month. Each additional user costs $67 USD per month.'},
      {type:'paragraph',text:'Billing begins at signup with the first monthly payment. The plan does not include a free trial.'}
    ]},
    {title:'6. PAYMENT AND ACTIVATION',blocks:[
      {type:'paragraph',text:'Billing begins at signup with the first monthly payment of $157 USD. There is no separate introductory activation fee or free trial.'},
      {type:'paragraph',text:'Any additional workspace or user charges must be disclosed before purchase. Access is activated after successful payment verification and completion of the applicable account requirements. A pending or unverified payment does not activate access.'}
    ]},
    {title:'7. BILLING AND RENEWAL',blocks:[
      {type:'paragraph',text:'The plan is billed monthly beginning with the first payment at signup. This card checkout does not authorize automatic recurring card charges. Any future recurring payment arrangement must be separately disclosed and authorized.'},
      {type:'paragraph',text:'The applicable Refund & Cancellation Policy and the customer’s applicable rights remain unchanged.'}
    ]}
  ],
  es: [
    {title:'5. PLAN Y PRECIOS',blocks:[
      {type:'paragraph',text:'El plan cuesta $157 USD al mes e incluye un espacio de trabajo y un usuario. Cada espacio de trabajo adicional cuesta $67 USD al mes. Cada usuario adicional cuesta $67 USD al mes.'},
      {type:'paragraph',text:'La facturación comienza al registrarse, con el primer pago mensual. El plan no incluye un período de prueba gratuito.'}
    ]},
    {title:'6. PAGO Y ACTIVACIÓN',blocks:[
      {type:'paragraph',text:'La facturación comienza al registrarse, con el primer pago mensual de $157 USD. No hay un cargo introductorio de activación por separado ni un período de prueba gratuito.'},
      {type:'paragraph',text:'Los cargos por espacios de trabajo o usuarios adicionales deben informarse antes de la compra. El acceso se activa tras verificar el pago correctamente y cumplir los requisitos aplicables de la cuenta. Un pago pendiente o no verificado no activa el acceso.'}
    ]},
    {title:'7. FACTURACIÓN Y RENOVACIÓN',blocks:[
      {type:'paragraph',text:'El plan se factura mensualmente a partir del primer pago al registrarse. Este checkout con tarjeta no autoriza cargos recurrentes automáticos. Cualquier acuerdo de pago recurrente futuro deberá informarse y autorizarse por separado.'},
      {type:'paragraph',text:'La Política de Reembolsos y Cancelación aplicable y los derechos aplicables del cliente no cambian.'}
    ]}
  ],
  pt: [
    {title:'5. PLANO E PREÇOS',blocks:[
      {type:'paragraph',text:'O plano custa US$ 157 por mês e inclui um espaço de trabalho e um usuário. Cada espaço de trabalho adicional custa US$ 67 por mês. Cada usuário adicional custa US$ 67 por mês.'},
      {type:'paragraph',text:'A cobrança começa no cadastro, com o primeiro pagamento mensal. O plano não inclui um período de teste gratuito.'}
    ]},
    {title:'6. PAGAMENTO E ATIVAÇÃO',blocks:[
      {type:'paragraph',text:'A cobrança começa no cadastro, com o primeiro pagamento mensal de US$ 157. Não há taxa introdutória de ativação separada nem período de teste gratuito.'},
      {type:'paragraph',text:'As cobranças por espaços de trabalho ou usuários adicionais devem ser informadas antes da compra. O acesso é ativado após a verificação bem-sucedida do pagamento e o cumprimento dos requisitos aplicáveis da conta. Um pagamento pendente ou não verificado não ativa o acesso.'}
    ]},
    {title:'7. FATURAMENTO E RENOVAÇÃO',blocks:[
      {type:'paragraph',text:'O plano é cobrado mensalmente a partir do primeiro pagamento no cadastro. Este checkout com cartão não autoriza cobranças recorrentes automáticas. Qualquer acordo futuro de pagamento recorrente deverá ser informado e autorizado separadamente.'},
      {type:'paragraph',text:'A Política de Reembolso e Cancelamento aplicável e os direitos aplicáveis do cliente permanecem inalterados.'}
    ]}
  ]
};

export function datafastSoloTermsHref(termsPath) {return termsPath;}
export function datafastSoloTermsContext(pathname) {
  // Never downgrade to the old price through a query, including historical
  // offer=datafast-solo links. Exact global routes only; exclude Ecuador.
  const m=/^\/(?:(es|pt)\/)?terms\/?$/.exec(pathname);
  if(!m)return null;
  const lang=m[1]||'en';
  return {lang,scoped:true,copy:{sections:COPY[lang]},href:pathname};
}
export function directPaidTermsSections(sections, context) {
  if(!context?.scoped)return sections;
  const replacements=new Map(context.copy.sections.map(s=>[Number.parseInt(s.title,10),s]));
  return sections.map(s=>replacements.get(Number.parseInt(s.title,10))||s);
}
