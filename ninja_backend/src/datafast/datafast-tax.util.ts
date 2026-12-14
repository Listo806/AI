export interface DatafastTax { zeroRatedCents: number; taxableCents: number; vatCents: number; }
export function datafastAmount(cents: number): string {
  if (!Number.isSafeInteger(cents) || cents < 0) throw new Error('Invalid monetary amount');
  return `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, '0')}`;
}
export function datafastTaxFields(total: number, tax: DatafastTax): Record<string, string> {
  const values = [tax.zeroRatedCents, tax.taxableCents, tax.vatCents];
  if (!Number.isSafeInteger(total) || total <= 0 || values.some(v => !Number.isSafeInteger(v) || v < 0) || values.reduce((a,b) => a+b, 0) !== total) throw new Error('Invalid Datafast tax breakdown');
  return {
    'customParameters[SHOPPER_VAL_BASE0]': datafastAmount(values[0]),
    'customParameters[SHOPPER_VAL_BASEIMP]': datafastAmount(values[1]),
    'customParameters[SHOPPER_VAL_IVA]': datafastAmount(values[2]),
  };
}
