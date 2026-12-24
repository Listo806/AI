// Datafast guide, section 5.3 / Figure 21: validate the hosted Cardholder
// onBeforeSubmitCard. Do not access PAN, CVV, expiry, or transfer card data.
// This guard is installed only on the v53 Phase 2 Sandbox new-card widget.
export function installV53CardholderGuard(host, locale) {
  const selector='input.wpwl-control-cardHolder, input[name="card.holder"]';
  const required=locale==='es'?'Campo requerido: nombre del titular de la tarjeta.':'Required: cardholder name.';
  const unavailable=locale==='es'?'No se pudo validar el nombre del titular. No envíes el pago.':'Cardholder validation unavailable. Do not submit payment.';
  let active=true, marked=null, hint=null, originalInvalid=null, originalDescription=null;
  const valid=field=>typeof field?.value==='string'&&field.value.trim().length>0;
  function clear() {
    if(marked){
      marked.classList.remove('df-v53-cardholder-invalid');
      if(originalInvalid===null)marked.removeAttribute('aria-invalid');else marked.setAttribute('aria-invalid',originalInvalid);
      if(originalDescription===null)marked.removeAttribute('aria-describedby');else marked.setAttribute('aria-describedby',originalDescription);
    }
    hint?.remove(); hint=null; marked=null;
  }
  function validate() {
    if(!active)return false;
    const field=host.querySelector(selector);
    if(valid(field)){clear();return true;}
    if(hint&&marked===field&&hint.isConnected)return false;
    clear();
    hint=host.ownerDocument.createElement('div');
    // One checkout widget is mounted per session. Use a local DOM ID, no payment data.
    hint.id='df-v53-cardholder-error';
    hint.className='df-v53-cardholder-error';
    hint.setAttribute('role','alert');
    hint.textContent=field?required:unavailable;
    if(field){
      marked=field;
      originalInvalid=field.getAttribute('aria-invalid');
      originalDescription=field.getAttribute('aria-describedby');
      field.classList.add('df-v53-cardholder-invalid');
      field.setAttribute('aria-invalid','true');
      field.setAttribute('aria-describedby',[originalDescription,hint.id].filter(Boolean).join(' '));
      field.after(hint);
      field.focus();
    }else host.appendChild(hint);
    return false;
  }
  function onInput(event){
    if(event.target?.matches?.(selector)&&valid(event.target)&&hint)clear();
  }
  // Native submit fallback. The documented widget callback also covers the
  // provider's own submit path. Never synthesize a payment or click.
  function onSubmit(event){
    if(event.target?.matches?.('form.wpwl-form-card')&&!validate()){
      event.preventDefault();event.stopImmediatePropagation();
    }
  }
  host.addEventListener('input',onInput,true);
  host.addEventListener('submit',onSubmit,true);
  return {validate,dispose(){active=false;host.removeEventListener('input',onInput,true);host.removeEventListener('submit',onSubmit,true);clear();}};
}
