import { useEffect, useState } from "react";
import DatafastPaymentResult from "./DatafastPaymentResult";
import { Link, useLocation, useSearchParams, useNavigate } from "react-router-dom";
import apiClient from "../../api/apiClient";
import { useAuth } from "../../context/AuthContext";
import { localePrefixFromPath, withLocalePrefix } from "../../i18n/funnelLocale";

export default function ConfirmedPayment() {
  const [params] = useSearchParams();
  return params.has('datafast') ? <DatafastPaymentResult key={params.get('datafast')} /> : <BankResult />;
}
function BankResult() {
  const [params] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const [continuing, setContinuing] = useState(false);
  const { user, loading, refreshUser } = useAuth();
  const id = params.get("transfer") || "";
  const prefix = localePrefixFromPath(location.pathname);
  const path = (p) => withLocalePrefix(prefix, p);
  const [result, setResult] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const valid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
  useEffect(() => {
    if (loading || !user?.id || !valid) return;
    let cancelled = false;
    const controller = new AbortController();
    setResult(null);
    apiClient.request(`/ecuador/bank-checkout/${encodeURIComponent(id)}`, {signal: controller.signal, cache: "no-store"})
      .then((r) => { if (!cancelled) setResult({id, owner: user.id, attempt, data: r}); })
      .catch(() => { if (!cancelled) setResult({id, owner: user.id, attempt, error: true}); });
    return () => { cancelled = true; controller.abort(); };
  }, [id, valid, user?.id, loading, attempt]);
  const current = result?.id === id && result?.owner === user?.id && result?.attempt === attempt ? result : null;
  const payment = current?.data;
  const confirmed = !loading && !!user?.id && valid && payment?.paymentConfirmed === true && payment?.id === id && payment.offerType === "regular" && ["monthly", "annual"].includes(payment.billing) && payment.status === "verified" && Number(payment.amount) > 0;
  const continueAccount = async () => {
    if (!confirmed || continuing) return;
    setContinuing(true);
    try {
      const fresh = await refreshUser();
      if (!fresh?.id || fresh.id !== user.id) { setAttempt(a => a + 1); return; }
      const verified = !!fresh.emailVerifiedAt;
      const pending = [fresh?.paymentStatus, fresh?.accountStatus].some(v => String(v || '').toLowerCase() === 'paid_email_verification_pending');
      navigate(path(verified && !pending ? '/onboarding' : '/verify-email'), {replace:true});
    } catch { setAttempt(a => a + 1); }
    finally { setContinuing(false); }
  };
  const pending = payment?.offerType === "regular" && ["pending_review", "awaiting_transfer"].includes(payment.status);
  const checking = loading || (!!user?.id && valid && !current);
  const es = prefix === "/es" || prefix === "/es-ec";
  const pt = prefix === "/pt";
  const tr = (en, spanish, portuguese) => es ? spanish : pt ? portuguese : en;
  return <main style={{minHeight:"75vh",display:"grid",placeItems:"center",padding:24}}>
    <section style={{maxWidth:480,width:"100%",padding:32,border:"1px solid #dbe2ea",borderRadius:16,textAlign:"center"}} aria-live="polite">
      <h1>{confirmed ? tr("Payment confirmed","Pago confirmado","Pagamento confirmado") : checking ? tr("Checking payment…","Verificando pago…","Verificando pagamento…") : pending ? tr("Payment pending","Pago pendiente","Pagamento pendente") : tr("Payment not confirmed","Pago no confirmado","Pagamento não confirmado")}</h1>
      <p>{confirmed ? tr("Your subscription payment has been verified.","Se ha verificado el pago de tu suscripción.","O pagamento da sua assinatura foi verificado.") : pending ? tr("Your bank transfer is awaiting verification.","Tu transferencia está pendiente de verificación.","Sua transferência aguarda verificação.") : tr("Only verified subscription payments can be confirmed here.","Solo se confirman pagos de suscripción verificados.","Somente pagamentos de assinatura verificados são confirmados aqui.")}</p>
      {confirmed && <button type="button" disabled={continuing} onClick={continueAccount}>{tr("Continue to your account","Continuar a tu cuenta","Continuar para sua conta")}</button>}
      {!loading && !user?.id && <Link to={`${path("/sign-in")}?next=${encodeURIComponent(location.pathname + location.search)}`}>{tr("Sign in","Iniciar sesión","Entrar")}</Link>}
      {!confirmed && !checking && user?.id && valid && <button type="button" onClick={() => setAttempt(a => a + 1)}>{tr("Check again","Comprobar de nuevo","Verificar novamente")}</button>}
      {!confirmed && <p><Link to={path("/pricing")}>{tr("Back to pricing","Volver a precios","Voltar aos preços")}</Link></p>}
    </section>
  </main>;
}
