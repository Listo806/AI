import DatafastGlobalCheckout from "./DatafastGlobalCheckout";
import { v54Route, v54PublicLocation } from "./datafastV54Flow.mjs";
import DatafastCheckoutEntry from "./DatafastCheckoutEntry";
import { getTaboolaClick } from "../../utils/taboola";
import React, { useState, useEffect, useRef } from "react";
import { Navigate, useNavigate, useSearchParams, useLocation } from "react-router-dom";
import {
  User, Mail, Phone, Layers, CreditCard, Calendar, Lock, ShieldCheck,
  Edit2, ExternalLink, HelpCircle, Zap, Landmark, Copy, MessageCircle, Info, CheckCircle2, Upload, X,
} from "lucide-react";
import { trackEvent, trackEventOnce, trackPurchase, setUserData, getGaClientId } from "../../utils/track";
import { useAuth } from "../../context/AuthContext";
import {
  fetchNuveiConfig, fetchNuveiSubscription, nuveiSaveToken, nuveiActivate, collectBrowserInfo,
  nuveiThreeDsContinue, nuveiListCards,
} from "../../api/nuveiApi";
import { mountNuveiForm } from "./nuveiSdk";
import apiClient from "../../api/apiClient";
import { clearSetupOffer } from "../../utils/offer";
import { buildLocalizedPath, localeCodeFromPath } from "../../i18n/locales";
import "./CheckoutNuvei.css";

const PLAN_DATA = {
  solo: { price: 127, startPrice: 11, users: 1 },
  team: { price: 297, startPrice: 22, users: 3 },
  growth: { price: 497, startPrice: 33, users: 5 },
};
const NUVEI_KEY = { solo: "solo", team: "business", growth: "scale" };
const PLAN_ALIASES = { solo: "solo", team: "team", growth: "growth", business: "team", scale: "growth", pro: "solo" };
const normalizePlan = (v) => { const k = String(v || "").trim().toLowerCase(); const m = PLAN_ALIASES[k]; return m && PLAN_DATA[m] ? m : null; };
const PENDING_SUB_KEY = "cortexa_nuvei_pending_sub";
const money = (v) => new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(v || 0);

const t = {
  en: {
    secureCheckout: "Secure Checkout", brand: "Agentic CRM",
    s1: "Account", s1s: "Completed", s2: "Plan", s2s: "Completed", s3: "Secure payment", s3s: "Your card details",
    infoTitle: "Your information", infoSub: "This is the account we'll create for your subscription.", edit: "Edit",
    fullName: "Full name", email: "Email address", phone: "Phone number",
    planTitle: "Your selected plan", planSub: "Review your plan details below.", changePlan: "Change plan",
    planNames: { solo: "Solo Plan", team: "Business Plan", growth: "Scale Plan" },
    userOne: "1 user", userMany: "{n} users", workspace: "One workspace included",
    activationFee: "Activation fee — due today", trial: "14-day trial", included: "Included",
    firstPayment: "First monthly payment — {date}", thenMonthly: "Then ${p}/month until canceled",
    dueToday: "Due today",
    payTitle: "Secure card payment", paySub: "Activate your account and begin your 14-day trial.",
    cardHint: "Enter your card in Nuvei's secure form:",
    agreePrefix: "I agree to the", terms: "Terms and Conditions", and: "and", privacy: "Privacy Policy",
    paySecurely: "Pay ${a} Securely", processing: "Activating your account...",
    tokenization: "Secure tokenization", threeds: "3DS protected",
    processedBy: "Secure payments processed by Nuvei / Datafast.",
    nextTitle: "What happens next?", nextSub: "You're almost set. Here's what to expect:",
    next1: "Account activated today", next1s: "Get instant access to Cortexa.",
    next2: "Manage or cancel from Billing", next2s: "You're in control anytime.",
    errTerms: "Please agree to the Terms and Conditions to continue.",
    errCard: "Please complete your card details.",
    errServer: "Something went wrong. Please try again or use another card.",
    errDeclined: "The payment could not be completed. Please try another card.",
    errAlreadySubscribed: "You already have an active {plan} subscription. To change plans, please contact support.",
    errConfig: "We could not load the payment form. Please refresh the page or try again in a moment.",
    errPending: "Your payment is still being verified. Please wait a moment and refresh, or contact support if this continues.",
    unavailable: "Payments are being finalized and are not available right now. Please contact support.",
  },
  es: {
    secureCheckout: "Pago seguro", brand: "CRM Agéntico",
    s1: "Cuenta", s1s: "Completado", s2: "Plan", s2s: "Completado", s3: "Pago seguro", s3s: "Datos de tu tarjeta",
    infoTitle: "Tu información", infoSub: "Esta es la cuenta que crearemos para tu suscripción.", edit: "Editar",
    fullName: "Nombre completo", email: "Correo electrónico", phone: "Número de teléfono",
    planTitle: "Tu plan seleccionado", planSub: "Revisa los detalles de tu plan.", changePlan: "Cambiar plan",
    planNames: { solo: "Plan Solo", team: "Plan Business", growth: "Plan Scale" },
    userOne: "1 usuario", userMany: "{n} usuarios", workspace: "Un espacio de trabajo incluido",
    activationFee: "Cuota de activación — a pagar hoy", trial: "Prueba de 14 días", included: "Incluida",
    firstPayment: "Primer pago mensual — {date}", thenMonthly: "Luego ${p}/mes hasta que canceles",
    dueToday: "Total a pagar hoy",
    payTitle: "Pago seguro con tarjeta", paySub: "Activa tu cuenta y comienza tu prueba de 14 días.",
    cardHint: "Ingresa tu tarjeta en el formulario seguro de Nuvei:",
    agreePrefix: "Acepto los", terms: "Términos y Condiciones", and: "y", privacy: "Política de Privacidad",
    paySecurely: "Pagar ${a} de forma segura", processing: "Activando tu cuenta...",
    tokenization: "Tokenización segura", threeds: "Protegido con 3DS",
    processedBy: "Pagos seguros procesados por Nuvei / Datafast.",
    nextTitle: "¿Qué sigue?", nextSub: "Ya casi está. Esto es lo que puedes esperar:",
    next1: "Cuenta activada hoy", next1s: "Acceso inmediato a Cortexa.",
    next2: "Administra o cancela desde Facturación", next2s: "Tú tienes el control en todo momento.",
    errTerms: "Acepta los Términos y Condiciones para continuar.",
    errCard: "Completa los datos de tu tarjeta.",
    errServer: "Algo salió mal. Inténtalo de nuevo o usa otra tarjeta.",
    errDeclined: "No se pudo completar el pago. Prueba con otra tarjeta.",
    errAlreadySubscribed: "Ya tienes una suscripción {plan} activa. Para cambiar de plan, contacta con soporte.",
    errConfig: "No pudimos cargar el formulario de pago. Actualiza la página o inténtalo en un momento.",
    errPending: "Tu pago aún se está verificando. Espera un momento y actualiza, o contacta con soporte si continúa.",
    unavailable: "Los pagos se están finalizando y no están disponibles en este momento. Contacta con soporte.",
  },
  pt: {
    secureCheckout: "Pagamento seguro", brand: "CRM Agêntico",
    s1: "Conta", s1s: "Concluído", s2: "Plano", s2s: "Concluído", s3: "Pagamento seguro", s3s: "Dados do seu cartão",
    infoTitle: "Suas informações", infoSub: "Esta é a conta que criaremos para a sua assinatura.", edit: "Editar",
    fullName: "Nome completo", email: "Endereço de e-mail", phone: "Número de telefone",
    planTitle: "Seu plano selecionado", planSub: "Confira os detalhes do seu plano.", changePlan: "Trocar plano",
    planNames: { solo: "Plano Solo", team: "Plano Business", growth: "Plano Scale" },
    userOne: "1 usuário", userMany: "{n} usuários", workspace: "Um workspace incluído",
    activationFee: "Taxa de ativação — a pagar hoje", trial: "Teste de 14 dias", included: "Incluído",
    firstPayment: "Primeiro pagamento mensal — {date}", thenMonthly: "Depois ${p}/mês até cancelar",
    dueToday: "Total a pagar hoje",
    payTitle: "Pagamento seguro com cartão", paySub: "Ative sua conta e comece seu teste de 14 dias.",
    cardHint: "Informe seu cartão no formulário seguro da Nuvei:",
    agreePrefix: "Concordo com os", terms: "Termos e Condições", and: "e", privacy: "Política de Privacidade",
    paySecurely: "Pagar ${a} com segurança", processing: "Ativando sua conta...",
    tokenization: "Tokenização segura", threeds: "Protegido por 3DS",
    processedBy: "Pagamentos seguros processados pela Nuvei / Datafast.",
    nextTitle: "O que acontece agora?", nextSub: "Está quase pronto. Veja o que esperar:",
    next1: "Conta ativada hoje", next1s: "Acesso imediato ao Cortexa.",
    next2: "Gerencie ou cancele em Faturamento", next2s: "Você tem o controle a qualquer momento.",
    errTerms: "Aceite os Termos e Condições para continuar.",
    errCard: "Preencha os dados do seu cartão.",
    errServer: "Algo deu errado. Tente novamente ou use outro cartão.",
    errDeclined: "Não foi possível concluir o pagamento. Tente outro cartão.",
    errAlreadySubscribed: "Você já tem uma assinatura {plan} ativa. Para trocar de plano, fale com o suporte.",
    errConfig: "Não conseguimos carregar o formulário de pagamento. Atualize a página ou tente novamente em instantes.",
    errPending: "Seu pagamento ainda está sendo verificado. Aguarde um momento e atualize, ou fale com o suporte se continuar.",
    unavailable: "Os pagamentos estão sendo finalizados e não estão disponíveis no momento. Fale com o suporte.",
  },
};

export default function CheckoutPage() {
  const {pathname}=useLocation();
  const isEcuador=pathname==="/es-ec/checkout"||pathname==="/es-ec/checkout/";
  const [params]=useSearchParams();
  if(isEcuador)return <DatafastCheckoutEntry BankCheckout={ExistingCheckoutPage}/>;
  const enabled=import.meta.env.VITE_DATAFAST_V54_ENABLED==='true';
  const canonical=v54PublicLocation(pathname,params,enabled);
  if(canonical)return <Navigate to={canonical} replace/>;
  if(v54Route(pathname,params,enabled))return <DatafastGlobalCheckout key={pathname+"?"+params.toString()}/>;
  return <ExistingCheckoutPage/>;
}

function ExistingCheckoutPage() {
  const navigate = useNavigate();
  const { refreshUser, user, loading: authLoading, setUser } = useAuth();
  const [searchParams] = useSearchParams();
  // The URL decides the language: /checkout is English, /es/checkout Spanish,
  // /pt/checkout Portuguese.
  const { pathname } = useLocation();
  const isEcuadorFlow = pathname === "/es-ec/checkout" || pathname.startsWith("/es-ec/");
  const [lang] = useState(() => isEcuadorFlow ? "es" : localeCodeFromPath(pathname));
  const tr = t[lang] || t.en;
  const ec = {
    bankTitle: "1. Transferencia bancaria",
    recommended: "Recomendado en Ecuador",
    bankSub: "Paga hoy tu primer mes y eliminamos la cuota de activación.",
    transferAmount: "Monto a transferir",
    paymentReference: "Referencia de pago",
    bank: "Banco", accountHolder: "Titular de la cuenta", accountType: "Tipo de cuenta",
    accountNumber: "Número de cuenta", taxId: "RUC", checking: "Corriente",
    sendConfirmation: "Enviar confirmación de transferencia",
    verification: "Tu cuenta se activa después de verificar el pago.",
    or: "O", cardTitle: "2. Tarjeta de crédito o débito",
    cardSub: "Paga la cuota de activación de ${a} y comienza tu prueba de 14 días.",
    bankToday: "Transferencia bancaria:", activationWaived: "Cuota de activación eliminada",
    cardToday: "Tarjeta:", chooseMethod: "Elige tu método de pago a la derecha.",
  };

  useEffect(() => {
    if (isEcuadorFlow) sessionStorage.setItem("cortexa_market", "EC");
  }, [isEcuadorFlow]);

  const resolvedPlan = normalizePlan(searchParams.get("plan") || localStorage.getItem("trialPlan"));
  const planIsValid = Boolean(resolvedPlan);
  const selectedPlan = resolvedPlan || "team";
  const plan = PLAN_DATA[selectedPlan];
  const nuveiPlanKey = NUVEI_KEY[selectedPlan];

  // Identity comes from the signed-in user first; localStorage is only a fallback
  // (it can hold a PREVIOUS person's details on a shared browser).
  const customer = {
    name: user?.name || localStorage.getItem("name") || "",
    email: user?.email || localStorage.getItem("email") || "",
    phone: user?.phone || localStorage.getItem("phone") || "",
    userId: user?.id || localStorage.getItem("trialUserId") || "",
  };
  useEffect(() => { if (user?.id) { localStorage.setItem("trialUserId", user.id); if (user.email) localStorage.setItem("email", user.email); } }, [user]);

  const [config, setConfig] = useState(null);
  const [consent, setConsent] = useState(false);
  const [formReady, setFormReady] = useState(false);
  const [paying, setPaying] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  // Bumped after a decline/error: Nuvei's SDK removes its form after every
  // tokenize response, so a fresh form must be mounted for the customer to retry.
  const [formGen, setFormGen] = useState(0);
  const [blocked, setBlocked] = useState(false); // already has a live subscription
  const submitRef = useRef(null);
  const mountedRef = useRef(false);
  const consentRef = useRef(false);
  useEffect(() => { consentRef.current = consent; }, [consent]);
  const payingRef = useRef(false);
  const processingRef = useRef(false);
  const formGenRef = useRef(0);
  useEffect(() => { payingRef.current = paying; }, [paying]);
  useEffect(() => { processingRef.current = processing; }, [processing]);
  useEffect(() => { formGenRef.current = formGen; }, [formGen]);
  const remountCount = useRef(0);
  const remountForm = () => {
    if (remountCount.current >= 3) { setErrorMsg(tr.errConfig); return; } // stop looping on a dead SDK
    remountCount.current += 1;
    mountedRef.current = false; setFormReady(false); setFormGen((g) => g + 1);
  };

  const nuveiPlan = (config?.plans || []).find((p) => p.key === nuveiPlanKey) || null;
  const directPaid = selectedPlan === "solo" && searchParams.get("source") === "direct-paid";
  const billing = searchParams.get("billing") === "annual" ? "annual" : "monthly";
  const directAmount = billing === "annual" ? 804 : 157;
  const renewalText = lang === "es" ? "Renovación automática hasta cancelar" : lang === "pt" ? "Renovação automática até cancelar" : "Automatically renews until canceled";
  const directLabel = lang === "es" ? (billing === "annual" ? "Suscripción anual" : "Suscripción mensual") : lang === "pt" ? (billing === "annual" ? "Assinatura anual" : "Assinatura mensal") : (billing === "annual" ? "Annual subscription" : "Monthly subscription");
  const setupFee = directPaid ? directAmount : nuveiPlan ? nuveiPlan.activation : plan.startPrice;
  const monthly = isEcuadorFlow ? plan.price : (nuveiPlan ? nuveiPlan.monthly : plan.price);
  const trialDays = nuveiPlan ? nuveiPlan.trialDays : 14;
  const firstDate = new Date(Date.now() + trialDays * 86400000)
    .toLocaleDateString(lang === "es" ? "es-ES" : lang === "pt" ? "pt-BR" : "en-US", { year: "numeric", month: "short", day: "numeric" });

  useEffect(() => { if (!planIsValid) navigate(isEcuadorFlow ? "/es-ec/pricing" : buildLocalizedPath("/pricing", lang), { replace: true }); }, [planIsValid, navigate, lang]);

  useEffect(() => { let c = false; fetchNuveiConfig().then((cf) => { if (!c) setConfig(cf); }); return () => { c = true; }; }, []);

  // A visitor with no session (fresh browser, expired login) must sign in first;
  // otherwise the checkout renders with no form and a disabled Pay button.
  const goSignIn = () => {
    // The sign-in return path may not carry a query string; the checkout reads
    // the plan back from localStorage.
    localStorage.setItem("trialPlan", selectedPlan);
    // Drop the stale in-memory user too, or the sign-in page bounces a
    // "logged-in" visitor straight back here without showing the form.
    try { setUser(null); } catch (e) { /* ignore */ }
    // Keep the customer in their language when they come back.
    const back = isEcuadorFlow ? "/es-ec/checkout" : buildLocalizedPath("/checkout", lang);
    const signIn = isEcuadorFlow ? "/es-ec/sign-in" : buildLocalizedPath("/sign-in", lang);
    navigate(`${signIn}?next=${encodeURIComponent(back + window.location.search)}`, { replace: true });
  };
  useEffect(() => {
    if (authLoading || !planIsValid) return;
    if (!user) goSignIn();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authLoading, user, planIsValid]);

  // Payment options could not be loaded (offline, blocked): say so instead of
  // showing an empty box with a dead Pay button.
  const [configFailed, setConfigFailed] = useState(false);
  useEffect(() => {
    if (config === null) { const t = setTimeout(() => setConfigFailed(true), 15000); return () => clearTimeout(t); }
    setConfigFailed(false);
  }, [config]);
  useEffect(() => { if (configFailed && !config) setErrorMsg(tr.errConfig); }, [configFailed, config]);

  // Checkout-start events, exactly once per checkout session and plan: wait
  // until the payment config has answered (or failed) so the fee is the real
  // one, and never again when the fee value settles or when the page reloads
  // on the way back from a 3D Secure challenge (?threeds=return).
  useEffect(() => {
    if (!user?.id || !planIsValid || !isEcuadorFlow) return;
    let stopped=false, timer;
    const record=async(attempt=0)=>{
      try { await apiClient.request('/analytics/checkout-events/start',{method:'POST'}); }
      catch { if(!stopped&&attempt<2)timer=setTimeout(()=>record(attempt+1),2000*(attempt+1)); }
    };
    record();
    return ()=>{stopped=true;clearTimeout(timer);};
  },[user?.id,planIsValid,isEcuadorFlow]);
  const checkoutTrackedRef = useRef(false);
  useEffect(() => {
    if (!planIsValid || checkoutTrackedRef.current) return;
    if (config === null && !configFailed) return;
    checkoutTrackedRef.current = true;
    const key = `checkout:${selectedPlan}${directPaid ? `:${billing}` : ""}`;
    trackEventOnce(`begin_checkout:${key}`, "begin_checkout", { plan: selectedPlan });
    trackEventOnce(`activation_intent:${key}`, "activation_intent", { plan: selectedPlan, offer: `$${setupFee}`, value: setupFee, currency: "USD" });
    trackEventOnce(`checkout_started:${key}`, "checkout_started", { plan: selectedPlan, value: setupFee, currency: "USD", language: lang });
  }, [selectedPlan, planIsValid, config, configFailed, setupFee, lang]);

  // Returning from a bank 3D Secure challenge, or waiting on a pending
  // verification: the backend callback finalizes the activation, so poll the
  // subscription and finish once it is live.
  const [awaiting, setAwaiting] = useState(false);
  const payStartedRef = useRef(0); // when this page's own Pay click happened
  const trackedRef = useRef(false);
  useEffect(() => {
    if (isEcuadorFlow || authLoading || !user || !planIsValid) return;
    if (searchParams.get("threeds") !== "return") return;
    setAwaiting(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authLoading, user, planIsValid]);
  useEffect(() => {
    if (!awaiting) return;
    let stop = false, tries = 0;
    setProcessing(true); setErrorMsg("");
    const fail = (msg) => { stop = true; setAwaiting(false); setProcessing(false); setPaying(false); setErrorMsg(msg); remountForm(); };
    const tick = async () => {
      if (stop) return;
      let sub = null;
      try {
        const res = await apiClient.request("/nuvei/subscription");
        sub = (res?.data ?? res)?.subscription ?? null;
      } catch (e) {
        if (/session expired/i.test(e?.message || "")) { goSignIn(); return; }
      }
      // No attempt on record (or only one from before this Pay click): there
      // is nothing to wait for.
      const created = sub?.created_at ? new Date(sub.created_at).getTime() : 0;
      const st = String(sub?.status || "");
      const oldFailed = ["payment_failed", "canceled", "refunded", "suspended"].includes(st)
        && payStartedRef.current && created && created < payStartedRef.current - 60000;
      if (!sub || oldFailed) { if (++tries >= 3) { fail(tr.errServer); return; } setTimeout(tick, 3000); return; }
      if (["verification_pending", "trialing", "active"].includes(st)) {
        // Record the purchase only for THIS checkout's subscription (the one
        // this tab just paid for), never for an older live subscription the
        // poll happens to return.
        let pendingSub = null;
        try { pendingSub = sessionStorage.getItem(PENDING_SUB_KEY); } catch (e) { /* ignore */ }
        const mine = (pendingSub && String(sub.id) === pendingSub)
          || (payStartedRef.current && created && created >= payStartedRef.current - 60000)
          // The bank's security step can finish in another tab or app, where
          // neither marker exists: a subscription created in the last 30
          // minutes is this checkout's. completeActivation still records each
          // transaction only once.
          || (created && Date.now() - created < 30 * 60 * 1000);
        if (mine) { await completeActivation(sub.activation_transaction_id || sub.id); return; }
        await finishAndLogin(); return;
      }
      if (["payment_failed", "canceled", "suspended", "refunded"].includes(st) || ++tries >= 20) {
        fail(st === "payment_failed" ? tr.errDeclined : st === "refunded" ? tr.errServer : tr.errPending); return;
      }
      setTimeout(tick, 3000);
    };
    tick();
    return () => { stop = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [awaiting]);

  // Every path that ends in a live subscription (immediate approval, bank
  // challenge, review, recovered network error) records the purchase once and
  // lands the customer in the app.
  async function completeActivation(transactionId) {
    // Once per transaction, across reloads too (the 3DS return reloads this page).
    const txKey = transactionId ? `cortexa_purchase_tracked:${transactionId}` : null;
    let alreadyTracked = false;
    if (txKey) { try { alreadyTracked = !!localStorage.getItem(txKey); localStorage.setItem(txKey, String(Date.now())); } catch (e) { /* ignore */ } }
    try { sessionStorage.removeItem(PENDING_SUB_KEY); } catch (e) { /* ignore */ }
    if (!trackedRef.current && !alreadyTracked) {
      trackedRef.current = true;
      try {
        setUserData({ email: customer.email, phone: customer.phone });
        trackPurchase({ value: setupFee, currency: "USD", offer: `$${setupFee}`, plan: selectedPlan, transactionId });
        trackEvent(directPaid ? "subscription_paid" : "trial_activated", { plan: selectedPlan, value: setupFee, currency: "USD" });
      } catch (e) { /* tracking must never block the customer */ }
    }
    await finishAndLogin();
  }

  const usersText = plan.users === 1 ? tr.userOne : tr.userMany.replace("{n}", String(plan.users));

  const finishAndLogin = async () => {
    localStorage.setItem("trialPlan", selectedPlan);
    localStorage.removeItem("password");
    clearSetupOffer();
    // Payment success is not account activation anymore. The backend only marks
    // the account pending after it has confirmed the Nuvei payment, then sends
    // the verification email. Never grant CRM access from this browser result.
    let fresh = null;
    try { fresh = await refreshUser(); } catch (e) {}
    const paymentStatus = String(fresh?.paymentStatus || "").toLowerCase();
    const accountStatus = String(fresh?.accountStatus || "").toLowerCase();
    const emailVerified = !!fresh?.emailVerifiedAt;
    const pending = paymentStatus === "paid_email_verification_pending" || accountStatus === "paid_email_verification_pending";

    if (pending || !emailVerified) {
      const verifyPath = isEcuadorFlow ? "/es-ec/verify-email" : buildLocalizedPath("/verify-email", lang);
      navigate(verifyPath, { replace: true });
      return;
    }

    // Returning customers whose backend already reports a paid/trialing state
    // and a verified email must not be sent back to email verification. Enter
    // the backend-gated onboarding route, which either resumes workspace setup
    // or forwards a completed customer to the correct CRM route.
    if (["active", "paid", "trialing"].includes(paymentStatus)) {
      const onboardingPath = isEcuadorFlow ? "/es-ec/onboarding" : buildLocalizedPath("/onboarding", lang);
      navigate(onboardingPath, { replace: true });
      return;
    }

    // Callback/reconciliation can land a few moments after the browser result.
    // Stay in the safe verification flow instead of opening the CRM.
    const verifyPath = isEcuadorFlow ? "/es-ec/verify-email" : buildLocalizedPath("/verify-email", lang);
    navigate(verifyPath, { replace: true });
  };

  // A customer who already has a live subscription never sees a second
  // payment form: a paid (trialing / active) account goes straight into the
  // app; a past-due one is told so (the backend also refuses the charge).
  useEffect(() => {
    if (isEcuadorFlow || authLoading || !user) return;
    if (searchParams.get("threeds") === "return") return; // the poll handles it
    let c = false;
    fetchNuveiSubscription().then((sub) => {
      if (c || !sub) return;
      const st = String(sub.status);
      if (["verification_pending", "trialing", "active"].includes(st)) { setBlocked(true); finishAndLogin(); return; }
    });
    return () => { c = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authLoading, user]);

  // Mount Nuvei's secure card form as soon as the page is ready.
  useEffect(() => {
    if (isEcuadorFlow || !config?.enabled || mountedRef.current || blocked) return;
    const userId = customer.userId || user?.id;
    if (!userId) return;
    mountedRef.current = true;
    setFormReady(false);
    (async () => {
      try {
        const form = await mountNuveiForm({
          containerSelector: "#nuvei-card-form",
          environment: config.environment,
          appCode: config.clientAppCode,
          appKey: config.clientAppKey,
          user: { id: userId, email: customer.email || user?.email },
          country: "ECU",
          locale: lang,
          onIncomplete: () => { setPaying(false); setErrorMsg(tr.errCard); },
        });
        submitRef.current = form.submit;
        // If Nuvei's secure fields never appear, say so and mount a fresh form
        // instead of leaving a dead Pay button.
        form.ready.then((ok) => { if (ok) { remountCount.current = 0; setFormReady(true); } else { setErrorMsg(tr.errConfig); remountForm(); } });
        const card = await form.done; // resolves after "Pay" click + valid card
        await handleTokenized(card);
      } catch (err) {
        setPaying(false);
        setErrorMsg(err?.message || tr.errServer);
        remountForm();
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [config, user, formGen, blocked]);

  // The bank asked the cardholder to authenticate (3D Secure). Nuvei returns
  // HTML, not URLs: `hidden_iframe` (device fingerprint) is rendered invisibly
  // for ~5s and then the authentication continues server-side;
  // `challenge_request` is the bank's own page, which takes over the window.
  // The bank posts the result to our server, which sends the browser back to
  // this page with ?threeds=return, where the poll above finishes the job.
  async function runThreeDs(result) {
    const ch = result?.challenge || {};
    const req = String(ch.challenge_request || "");
    if (/^https?:\/\//i.test(req.trim())) { window.location.href = req.trim(); return; }
    if (req.trim()) {
      try {
        document.open();
        document.write(req);
        document.close();
        return;
      } catch (e) { /* fall through */ }
    }
    if (ch.hidden_iframe) {
      try {
        const frame = document.createElement("iframe");
        frame.setAttribute("aria-hidden", "true");
        frame.style.cssText = "position:absolute;width:0;height:0;border:0;visibility:hidden;";
        document.body.appendChild(frame);
        const doc = frame.contentDocument || frame.contentWindow?.document;
        if (doc) { doc.open(); doc.write(ch.hidden_iframe); doc.close(); }
      } catch (e) { /* ignore: the server-side continue still runs */ }
      await new Promise((r) => setTimeout(r, 5500));
      let next = null;
      try { next = await nuveiThreeDsContinue(result.subscriptionId); } catch (e) { setAwaiting(true); return; }
      if (next?.requires3ds && next?.challenge) return runThreeDs(next);
      return finishActivation(next);
    }
    // 3DS requested without browser content: continue server-side (Nuvei is
    // waiting for auth_continue), then let the poll finish it.
    try {
      const next = await nuveiThreeDsContinue(result.subscriptionId);
      if (next?.requires3ds && next?.challenge && (next.challenge.challenge_request || next.challenge.hidden_iframe)) return runThreeDs(next);
      if (next?.status && next.status !== "pending_activation") return finishActivation(next);
    } catch (e) { /* fall through to polling */ }
    setAwaiting(true);
  }

  async function finishActivation(result) {
    if (result?.requires3ds && result?.challenge) return runThreeDs(result);
    if (result?.status === "pending_activation") {
      // Anti-fraud / bank review / 3DS in flight: the server finalizes it and
      // this page keeps polling until the account is live.
      setAwaiting(true); return;
    }
    if (result?.status === "verification_pending" || result?.status === "trialing" || result?.status === "active") {
      await completeActivation(result.transactionId);
      return;
    }
    setProcessing(false); setPaying(false); setErrorMsg(result?.message || tr.errDeclined); remountForm();
  }

  async function handleTokenized(card) {
    setProcessing(true);
    setErrorMsg("");
    let cardId = null;
    try {
      if (card?.reuseSavedCard && !card?.token) {
        // Nuvei reported this exact card as already stored for this customer
        // (a retry with the same card) without echoing its token: charge the
        // stored card instead of telling the customer it was declined.
        const list = await nuveiListCards();
        const cards = list?.cards || [];
        // Never guess: only the card the customer just typed (by last4), or
        // the single card on file.
        const match = card.last4 ? cards.find((c) => c.last4 === card.last4) : (cards.length === 1 ? cards[0] : null);
        if (!match?.id) throw new Error(tr.errDeclined);
        cardId = match.id;
      } else {
        // A fresh token, or the existing token Nuvei echoed for an already
        // stored card (save-token is idempotent per token).
        const saved = await nuveiSaveToken(card);
        if (!saved?.cardId) throw new Error(tr.errServer);
        cardId = saved.cardId;
      }
      const testScenario = searchParams.get("test3ds") || undefined; // staging-only hook, ignored in production
      const result = await nuveiActivate({
        planKey: directPaid ? "solo-paid" : nuveiPlanKey, cardId,
        ...(directPaid ? { billingCycle: billing } : {}),
        browserInfo: collectBrowserInfo(),
        termUrl: `${window.location.origin}${isEcuadorFlow ? "/es-ec/checkout" : buildLocalizedPath("/checkout", lang)}?plan=${selectedPlan}&threeds=return${directPaid ? `&source=direct-paid&billing=${billing}` : ""}`, 
        // GA4 client id of this browser, so the server-side
        // payment_confirmed_backend event joins this visitor's GA4 session.
        gaClientId: getGaClientId() || undefined,
        taboolaClickId: getTaboolaClick(),
        ...(testScenario ? { testScenario } : {}),
      });
      // Remember which subscription this tab is paying for, so the 3DS /
      // pending poll only reports THIS purchase.
      if (result?.subscriptionId) { try { sessionStorage.setItem(PENDING_SUB_KEY, String(result.subscriptionId)); } catch (e) { /* ignore */ } }
      await finishActivation(result);
    } catch (err) {
      if (/session expired/i.test(err?.message || "")) { goSignIn(); return; }
      if (cardId && /failed to fetch|networkerror|load failed|timed? ?out|api error: 5\d\d|internal server|bad gateway|gateway time/i.test(err?.message || "")) {
        // The charge request left the browser but no answer came back: the
        // server may well have completed it. Poll instead of asking for a
        // second payment.
        setAwaiting(true); return;
      }
      setProcessing(false); setPaying(false); setErrorMsg(err?.message || tr.errServer); remountForm();
    }
  }

  async function payNow() {
    if (blocked) return;
    setErrorMsg("");
    if (!consentRef.current) { setErrorMsg(tr.errTerms); return; }
    if (!formReady) return;
    setPaying(true);
    payStartedRef.current = Date.now();
    // Confirm the session is still valid before tokenizing (access tokens expire).
    try { await apiClient.request("/users/me"); } catch (e) { if (/session expired/i.test(e?.message || "")) { goSignIn(); return; } }
    const ok = submitRef.current && submitRef.current();
    if (!ok) { setPaying(false); setErrorMsg(tr.errServer); return; }
    // If the secure form never answers the submit, do not leave a frozen button.
    const gen = formGen;
    setTimeout(() => {
      if (!processingRef.current && payingRef.current && formGenRef.current === gen) {
        setPaying(false); setErrorMsg(tr.errServer); remountForm();
      }
    }, 60000);
  }

  const go = (path) => navigate(isEcuadorFlow ? `/es-ec${path}` : buildLocalizedPath(path, lang));

  // Read the merchant's configured bank details from the same backend used by ListoQasa.
  // A user-derived CX code is NOT a payment reference and must never be shown as one.
  const [ecBank, setEcBank] = useState(null);
  useEffect(() => {
    if (!isEcuadorFlow) return;
    const controller = new AbortController();
    const base = (import.meta.env.VITE_API_BASE_URL || 'https://backend.cortexaaicrm.com/api').replace(/\/$/, '');
    fetch(`${base}/marketplace/plans/bank-details`, {signal: controller.signal})
      .then(r => { if (!r.ok) throw new Error('Bank configuration unavailable'); return r.json(); })
      .then(data => setEcBank(data?.configured ? data : null))
      .catch(() => setEcBank(null));
    return () => controller.abort();
  }, [isEcuadorFlow]);
  const [ecOrder,setEcOrder] = useState(null);
  const [ecTxn,setEcTxn] = useState('');
  const [ecDialog,setEcDialog] = useState(false);
  const [ecReceipt,setEcReceipt] = useState(null);
  const [ecSubmitting,setEcSubmitting] = useState(false);
  const [ecMessage,setEcMessage] = useState('');
  const paymentReference = ecOrder?.reference || '';
  const ecBilling = searchParams.get('billing') || 'monthly';
  const ecSource = searchParams.get('source') || '';
  const ecConfirmed = ['pending_review','verified'].includes(ecOrder?.status);
  const ecIsTrial = ecSource === 'trial';
  const ecTrialFee = plan.startPrice;
  const ecSubtotal = directPaid ? directAmount : ecIsTrial ? ecTrialFee : plan.price;
  const ecTotal = Number(ecOrder?.amount ?? Math.round(ecSubtotal * 115) / 100);
  const ecTax = Math.max(0, Math.round((ecTotal - ecSubtotal) * 100) / 100);
  const ecRenewalTotal = Math.round((directPaid ? directAmount : plan.price) * 115) / 100;
  useEffect(() => {
    if (!isEcuadorFlow || !user?.id || !ecBank?.configured || !planIsValid) return;
    let canceled = false;
    apiClient.request('/ecuador/bank-checkout/create', {method:'POST', body:JSON.stringify({planKey:nuveiPlanKey,billing:ecBilling,source:ecSource,taboolaClickId:getTaboolaClick()})})
      .then(order => { if (!canceled) setEcOrder(order); })
      .catch(err => { if (!canceled) setEcMessage(err?.message || 'No se pudo generar la referencia de pago.'); });
    return () => { canceled = true; };
  }, [isEcuadorFlow, user?.id, ecBank?.configured, planIsValid, nuveiPlanKey, ecBilling, ecSource]);
  const ecBankHolder = ecBank?.accountHolder || "";
  const ecBankAccount = ecBank?.accountNumber || "";
  const ecRuc = ecBank?.ruc || "";
  const maskEnd = (value) => value ? `••••••${value.slice(-4)}` : "—";
  const copyValue = async (value) => { try { await navigator.clipboard.writeText(String(value)); } catch (_) {} };
  const createBankOrder = async () => {
    if(!ecBank?.configured) {setEcMessage('Verifica los datos bancarios.');return;}
    setEcSubmitting(true);setEcMessage('');
    try {const result=await apiClient.request('/ecuador/bank-checkout/create',{method:'POST',body:JSON.stringify({planKey:nuveiPlanKey,billing:ecBilling,source:ecSource,taboolaClickId:getTaboolaClick()})});setEcOrder(result);}
    catch(e){setEcMessage(e?.message||'No se pudo generar la referencia.');}
    finally{setEcSubmitting(false);}
  };
  const sendTransferConfirmation = async () => {
    if (!ecOrder?.id || ecTxn.trim().length < 4) { setEcMessage('Introduce la referencia bancaria (mínimo 4 caracteres).'); return; }
    setEcSubmitting(true); setEcMessage('');
    try {
      // Existing Cortexa confirmation endpoint accepts bankTransactionReference.
      // Never silently claim a receipt was uploaded when the API has no upload contract.
      const result = await apiClient.request(`/ecuador/bank-checkout/${ecOrder.id}/confirm`, {
        method: 'POST', body: JSON.stringify({bankTransactionReference:ecTxn.trim()})
      });
      setEcOrder(result); setEcDialog(false);
      if (result.offerType === "regular" && result.id) {
        navigate(`/es-ec/checkout/success?transfer=${encodeURIComponent(result.id)}`);
        return;
      }
      setEcMessage('Confirmación recibida. Verificación de pago pendiente. Te avisaremos por correo electrónico cuando tu plan esté activo.');
    } catch(e) { setEcMessage(e?.message || 'No se pudo enviar la confirmación.'); }
    finally { setEcSubmitting(false); }
  };

  return (
    <main className={`cxo-page ${isEcuadorFlow ? "ec-checkout-page" : ""}`}>
      <div className="cxo-wrap">
        {isEcuadorFlow && <div className="ec-process-banner"><CheckCircle2 size={24}/><div><strong>Tu cuenta está casi lista. Activa tu plan.</strong><p>Transfiere el importe indicado y envíanos tu confirmación. Cuando verifiquemos el pago, recibirás un correo electrónico. Después, vuelve a iniciar sesión para acceder a tu CRM.</p></div></div>}
        <div className="cxo-grid">
          {/* LEFT */}
          <div className="cxo-col cxo-left-col">
            <section className="cxo-card">
              <div className="cxo-chead">
                <div className="cxo-icon"><User size={20} /></div>
                <div className="cxo-chead-copy"><h2>{tr.infoTitle}</h2><p>{tr.infoSub}</p></div>
                <button className="cxo-editlink" onClick={() => navigate(isEcuadorFlow ? "/es-ec/account/profile" : "/account/profile")}>{tr.edit} <Edit2 size={14} /></button>
              </div>
              <div className="cxo-fields">
                <div><label className="cxo-label">{tr.fullName}</label><div className="cxo-input"><User size={17} /><input value={customer.name} readOnly /></div></div>
                <div><label className="cxo-label">{tr.email}</label><div className="cxo-input"><Mail size={17} /><input value={customer.email} readOnly /></div></div>
                <div><label className="cxo-label">{tr.phone}</label><div className="cxo-input"><Phone size={17} /><input value={customer.phone} readOnly /></div></div>
              </div>
            </section>

            <section className="cxo-card">
              <div className="cxo-chead">
                <div className="cxo-icon"><Layers size={20} /></div>
                <div className="cxo-chead-copy"><h2>{tr.planTitle}</h2><p>{tr.planSub}</p></div>
                <button className="cxo-editlink" onClick={() => go("/pricing")}>{tr.changePlan} <ExternalLink size={14} /></button>
              </div>
              <div className="cxo-plan-name">{tr.planNames[selectedPlan]}</div>
              <div className="cxo-plan-sub">{usersText}</div>
              <div className="cxo-plan-sub">{tr.workspace}</div>
              <div className="cxo-divider" />
              {isEcuadorFlow ? (
                <>
                  <div className="ec-price-breakdown"><div><span>Subtotal del plan</span><b>${money(ecSubtotal)}</b></div><div><span>IVA (15%)</span><b>${money(ecTax)}</b></div><div><strong>Total a transferir</strong><strong>${money(ecTotal)}</strong></div></div>
                  <div className="ec-plan-option ec-bank-option"><Landmark size={19}/><b>Transferencia bancaria</b><span><strong>${money(ecTotal)} hoy</strong><small>{ecIsTrial ? `Prueba de 14 días · Después: $${money(ecRenewalTotal)}/mes (IVA incluido)` : `Renovación ${directPaid && billing === "annual" ? "anual" : "mensual"}: $${money(ecRenewalTotal)} (IVA incluido)`}</small></span></div>
                </>
              ) : (
                <>
                  {directPaid ? <><div className="cxo-row"><span>{directLabel}</span><b>${money(setupFee)}</b></div><p className="cxo-note">{renewalText}</p></> : <>
                  <div className="cxo-row"><span>{tr.activationFee}</span><b>${money(setupFee)}</b></div>
                  <div className="cxo-row"><span>{tr.trial}</span><span className="inc">{tr.included}</span></div>
                  <div className="cxo-row"><span>{tr.firstPayment.replace("{date}", firstDate)}</span><b>${money(monthly)}</b></div>
                  <p className="cxo-note">{tr.thenMonthly.replace("{p}", money(monthly))}</p></>}
                  <div className="cxo-divider" />
                  <div className="cxo-total"><strong>{tr.dueToday}</strong><div className="amt"><em>USD</em><b>${money(setupFee)}</b></div></div>
                </>
              )}
            </section>
          </div>

          {/* RIGHT */}
          <div className="cxo-col cxo-right-col">
            {isEcuadorFlow ? (
              <section className="cxo-card ec-bank-card ec-approved-payment">
                <div className="ec-pay-head"><div className="cxo-icon ec-bank-icon"><Landmark size={27}/></div><div><h2>Transferencia bancaria <span>Recomendado en Ecuador</span></h2><p>{ecIsTrial ? 'Paga la activación de tu prueba de 14 días. No se descuenta de la mensualidad posterior.' : 'Paga tu suscripción mediante transferencia.'}</p></div></div>
                <div className="ec-bank-top">
                  <div><small>Monto a transferir (USD)</small><strong>${money(ecTotal)}</strong><button type="button" aria-label="Copiar monto" onClick={()=>copyValue(ecTotal.toFixed(2))}><Copy size={18}/></button></div>
                  <div><small>Referencia de pago</small><strong>{paymentReference || (ecSubmitting ? 'Generando…' : 'Generando…')}</strong><button type="button" aria-label="Copiar referencia" disabled={!paymentReference} onClick={()=>copyValue(paymentReference)}><Copy size={18}/></button></div>
                </div>
                <div className="ec-bank-details">
                  {[["Banco",ecBank?.bankName],["Titular de la cuenta",ecBankHolder],["Tipo de cuenta",ecBank?.accountType || '—'],["Número de cuenta",ecBankAccount],["RUC",ecRuc]].map(([label,value])=><div key={label}><span>{label}:</span><b>{value || '—'}</b><button type="button" aria-label={`Copiar ${label}`} disabled={!value} onClick={()=>copyValue(value)}><Copy size={16}/></button></div>)}
                </div>
                <div className="ec-instruction"><Info size={19}/> Usa la referencia de pago al realizar tu transferencia.</div>
                <div className="cxo-consent"><a href="/es-ec/terms" target="_blank" rel="noreferrer">{tr.terms}</a> · <a href="/es-ec/privacy-policy" target="_blank" rel="noreferrer">{tr.privacy}</a></div>
                <button type="button" className="ec-whatsapp" disabled={!ecBank?.configured || ecSubmitting || !paymentReference || ecConfirmed} onClick={()=>setEcDialog(true)}><MessageCircle size={19}/> Enviar confirmación de transferencia</button>
                {ecMessage && <p className="ec-feedback" role="status">{ecMessage}</p>}
                {!ecBank?.configured && <p className="cxo-err">Los datos bancarios no están disponibles. No realices ninguna transferencia.</p>}
                <p className="ec-verify"><Info size={16}/> {ecOrder?.status==='pending_review' ? 'Confirmación recibida. Pago pendiente de verificación.' : 'Tu cuenta se activa después de verificar el pago.'}</p>
              </section>
            ) : (
            <section className="cxo-card cxo-payment-card">
              <div className="cxo-chead">
                <div className="cxo-icon"><CreditCard size={20} /></div>
                <div className="cxo-chead-copy"><h2>{tr.payTitle}</h2><p>{directPaid ? directLabel : tr.paySub}</p></div>
                <CardBrands />
              </div>

              {config && !config.enabled ? (
                <p className="cxo-err">{tr.unavailable}</p>
              ) : (
                <>
                  
                  <div id="nuvei-card-form" className="cxo-nuvei-host" />

                  <label className="cxo-consent">
                    <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
                    <span>{tr.agreePrefix} <a href={buildLocalizedPath("/terms", lang)} target="_blank" rel="noreferrer">{tr.terms}</a> {tr.and} <a href={buildLocalizedPath("/privacy-policy", lang)} target="_blank" rel="noreferrer">{tr.privacy}</a>.</span>
                  </label>

                  {errorMsg && <div className="cxo-err">{errorMsg}</div>}

                  <button className="cxo-pay" onClick={payNow} disabled={!formReady || paying || processing || !consent}>
                    <Lock size={17} /> {processing ? tr.processing : tr.paySecurely.replace("{a}", money(setupFee))}
                  </button>

                  <div className="cxo-badges">
                    <div className="cxo-badge"><ShieldCheck size={18} /> {tr.tokenization}</div>
                    <div className="cxo-badge"><Lock size={18} /> {tr.threeds}</div>
                  </div>
                  <div className="cxo-processedby">{tr.processedBy}</div>
                </>
              )}
            </section>
            )}
          </div>
        </div>

        {!isEcuadorFlow && <div className="cxo-next">
          <div className="cxo-next-item"><div className="cxo-next-badge"><Zap size={17} /></div><div><b>{tr.nextTitle}</b><small>{tr.nextSub}</small></div></div>
          <div className="cxo-next-item"><div className="cxo-next-badge">1</div><div><b>{directPaid ? (lang === "es" ? "Verifica tu correo" : lang === "pt" ? "Verifique seu e-mail" : "Verify your email") : tr.next1}</b><small>{directPaid ? directLabel : tr.next1s}</small></div></div>
          <div className="cxo-next-item"><div className="cxo-next-badge">2</div><div><b>{tr.next2}</b><small>{tr.next2s}</small></div></div>
        </div>}
        {isEcuadorFlow && <div className="ec-bottom-banner"><ShieldCheck size={21}/><div><small>SIGUIENTE PASO</small><strong>{ecConfirmed ? 'Confirmación recibida. Verificación de pago pendiente.' : 'Verificación del pago y activación de tu plan'}</strong><p>{ecConfirmed ? 'Te avisaremos por correo cuando tu plan esté activo. Después podrás iniciar sesión en tu CRM.' : 'Envía la confirmación de tu transferencia. Cuando verifiquemos los fondos, te avisaremos por correo electrónico.'}</p></div></div>}
        <nav aria-label={lang === "es" ? "Información legal" : lang === "pt" ? "Informações legais" : "Legal information"} className="cxo-consent" style={{display: "flex", flexWrap: "wrap", justifyContent: "center", gap: "8px 16px", marginTop: 24}}>
          {[["/terms", tr.terms], ["/privacy-policy", tr.privacy], ["/contact", isEcuadorFlow || lang === "es" ? "Contacto" : lang === "pt" ? "Contato" : "Contact"]].map(([path, label]) => (
            <a key={path} href={isEcuadorFlow ? `/es-ec${path}` : buildLocalizedPath(path, lang)} target="_blank" rel="noopener noreferrer">{label}</a>
          ))}
        </nav>
      </div>
      {isEcuadorFlow && ecDialog && <div className="ec-modal-backdrop" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget&&!ecSubmitting)setEcDialog(false)}}><div className="ec-modal" role="dialog" aria-modal="true" aria-labelledby="ec-modal-title"><button type="button" className="ec-modal-close" aria-label="Cerrar" disabled={ecSubmitting} onClick={()=>setEcDialog(false)}><X size={19}/></button><h2 id="ec-modal-title">Confirmar transferencia bancaria</h2><p>Introduce la referencia de tu operación bancaria para solicitar la verificación.</p><label>Referencia de la transacción bancaria<input value={ecTxn} maxLength={120} onChange={e=>setEcTxn(e.target.value)} placeholder="Número de comprobante del banco" /></label><p className="ec-modal-note">La confirmación no activa el plan automáticamente. Nuestro equipo verificará el pago.</p><div className="ec-modal-actions"><button type="button" onClick={()=>setEcDialog(false)} disabled={ecSubmitting}>Cancelar</button><button type="button" disabled={ecSubmitting||ecTxn.trim().length<4} onClick={sendTransferConfirmation}>{ecSubmitting?'Enviando…':'Enviar confirmación'}</button></div></div></div>}
    </main>
  );
}

function CardBrands() {
  return (
    <div className="cxo-cards-accepted">
      <svg className="cxo-brandlogo" viewBox="0 0 48 32" width="34" height="22" aria-label="Visa">
        <rect width="48" height="32" rx="4" fill="#fff" stroke="#e6e8ee" />
        <text x="24" y="21" textAnchor="middle" fontSize="12" fontWeight="700" fill="#1a1f71" fontFamily="Arial">VISA</text>
      </svg>
      <svg className="cxo-brandlogo" viewBox="0 0 48 32" width="34" height="22" aria-label="Mastercard">
        <rect width="48" height="32" rx="4" fill="#fff" stroke="#e6e8ee" />
        <circle cx="20" cy="16" r="8" fill="#eb001b" />
        <circle cx="28" cy="16" r="8" fill="#f79e1b" fillOpacity="0.9" />
      </svg>
    </div>
  );
}
