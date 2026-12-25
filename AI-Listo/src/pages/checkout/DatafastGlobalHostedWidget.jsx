import React,{useEffect,useRef,useState} from 'react';

// The hosted provider exclusively owns the descendants of this empty container.
// Never render a React-owned paymentWidgets form: COPYandPAY may replace it.
export class GlobalWidgetBoundary extends React.Component {
  constructor(props){super(props);this.state={failed:false};}
  static getDerivedStateFromError(){return {failed:true};}
  componentDidCatch(){this.props.onFault('render');}
  render(){return this.state.failed?null:this.props.children;}
}

export default function DatafastGlobalHostedWidget({order,resultUrl,t,locale,compactPayLabel,reviewOnly=false,onFault}){
  const hostRef=useRef(null),faultRef=useRef(onFault);
  faultRef.current=onFault;
  const [ready,setReady]=useState(false),[inactive,setInactive]=useState(false);
  useEffect(()=>{
    const host=hostRef.current;if(!host)return;
    let active=true,initialized=false,readyFlag=false,requested=false,loaded=false,timer;
    const optional=order.environment==='sandbox'&&order.phase===2;
    const previous=window.wpwlOptions,validation=document.createElement('script'),widget=document.createElement('script');
    const sourceForm=document.createElement('form');
    sourceForm.className='paymentWidgets';sourceForm.action=resultUrl;sourceForm.dataset.brands=order.brands;
    host.replaceChildren(sourceForm);
    host.inert=true;
    setReady(false);setInactive(false);
    const block=e=>{if(reviewOnly||!readyFlag||!active){e.preventDefault();e.stopImmediatePropagation();}};
    host.addEventListener('submit',block,true);
    const disableRegistration=()=>{for(const el of host.querySelectorAll('input[name="createRegistration"]')){el.checked=false;el.disabled=true;}};
    let observer;
    const fail=reason=>{
      if(!active)return;
      active=false;readyFlag=false;host.inert=true;window.clearTimeout(timer);
      observer?.disconnect();widget.remove();validation.remove();
      setReady(false);
      console.warn('[Datafast v54] Hosted form unavailable:',reason);
      faultRef.current(reason);
    };
    const finish=()=>{
      if(!active||!initialized)return;
      try{
        const form=host.querySelector('form.wpwl-form-card');
        const pay=form?.querySelector('.wpwl-button-pay');
        // Provider may fire onReady just before its DOM insertion; observe until timeout.
        if(!form||!pay)return;
        disableRegistration();
        if(pay.tagName==='INPUT'){if(pay.value!==compactPayLabel)pay.value=compactPayLabel;}
        else if(pay.textContent!==compactPayLabel)pay.textContent=compactPayLabel;
        if(reviewOnly){
          // Screenshot review only. The whole provider subtree is inert, and no
          // submission is permitted by either DOM or the provider callback.
          if('disabled' in pay)pay.disabled=true;
        }
        readyFlag=true;window.clearTimeout(timer);host.inert=reviewOnly;setReady(true);
      }catch{fail('widgetInit');}
    };
    observer=new window.MutationObserver(finish);
    observer.observe(host,{childList:true,subtree:true});
    const options={style:'card',locale,onReady(){initialized=true;finish();},
      onBeforeSubmitCard(){if(!active||!readyFlag||reviewOnly)return false;disableRegistration();return true;}};
    window.wpwlOptions=options;
    const requestWidget=()=>{if(!active||requested)return;requested=true;document.body.appendChild(widget);};
    validation.src=order.additionalValidationsUrl;widget.src=order.widgetUrl;
    validation.async=true;widget.async=true;validation.referrerPolicy='no-referrer';widget.referrerPolicy='no-referrer';
    widget.onerror=()=>fail('widgetScript');widget.onload=()=>{loaded=true;finish();};
    validation.onload=()=>{if(!optional)requestWidget();};
    validation.onerror=()=>{if(!active)return;if(optional){setInactive(true);console.warn('[Datafast v54] Additional validation script unavailable in Sandbox.');}else fail('validationScript');};
    timer=window.setTimeout(()=>{if(!readyFlag)fail(!requested?'validationTimeout':loaded?'widgetInit':'widgetTimeout');},20000);
    document.body.appendChild(validation);if(optional)requestWidget();
    return ()=>{
      active=false;readyFlag=false;host.inert=true;window.clearTimeout(timer);observer.disconnect();
      host.removeEventListener('submit',block,true);
      validation.onload=null;validation.onerror=null;widget.onload=null;widget.onerror=null;
      validation.remove();widget.remove();host.replaceChildren();
      if(window.wpwlOptions===options){if(previous===undefined)delete window.wpwlOptions;else window.wpwlOptions=previous;}
    };
  },[order,resultUrl,locale,compactPayLabel,reviewOnly]);
  return <div className="df-host" data-ready={String(ready)} aria-busy={!ready}>
    <p role="status">{ready?t.ready:t.loading}</p>
    {inactive&&<p role="status">{t.validationInactive}</p>}
    {reviewOnly&&<p role="status" className="df54-warning">{t.reviewOnly}</p>}
    <div ref={hostRef} className="df54-provider-host"/>
  </div>;
}
