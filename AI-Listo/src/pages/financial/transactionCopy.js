// Localized new copy without replacing the application's entire locale files.
const COPY = {
  en: { record: "Record Transaction", note: "Record a payment or transfer made outside Cortexa." },
  es: { record: "Registrar transacción", note: "Registra un pago o una transferencia realizada fuera de Cortexa." },
  pt: { record: "Registrar transação", note: "Registre um pagamento ou uma transferência realizada fora da Cortexa." },
};
export const transactionCopy = (locale) => COPY[String(locale || "en").toLowerCase().split("-")[0]] || COPY.en;
