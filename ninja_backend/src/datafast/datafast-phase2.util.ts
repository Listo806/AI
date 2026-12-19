import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import { createHash } from 'crypto';
import { isIP } from 'net';
import { datafastAmount } from './datafast-tax.util';
export function phase2Fields(input:any, userId:string, email:string, ip:string, plan:string, period:string, netCents:number, channel?:string):Record<string,string> {
  const p=input?.payer;
  const field=(key:string,min:number,max:number,pattern?:RegExp):string=>{
    const v=typeof p?.[key]==='string'?p[key].trim():'';
    if(v.length<min||v.length>max||/[\x00-\x1f\x7f]/.test(v)||(pattern&&!pattern.test(v))) throw new BadRequestException(`Invalid payer ${key}`);
    return v;
  };
  if(!isIP(ip)||!email||email.length<6||email.length>128||!/^\S+@\S+\.\S+$/.test(email)) throw new BadRequestException('Invalid customer IP or email');
  const merchant=channel ?? process.env.DATAFAST_PHASE2_MERCHANT_NAME?.trim();
  if(!merchant||merchant.length>30||!/^[a-zA-Z0-9 ]+$/.test(merchant)) throw new ServiceUnavailableException('Phase 2 merchant name not configured');
  // The guide specifies ten characters: pad shorter IDs; truncate only a declared Ecuadorian RUC.
  const doc=field('documentId',1,p?.documentType==='RUC'?13:10,/^[a-zA-Z0-9]+$/);
  if(p?.documentType==='RUC' && !/^\d{13}$/.test(doc)) throw new BadRequestException('Invalid RUC');
  const documentId=p?.documentType==='RUC'?doc.slice(0,10):doc.padStart(10,'0');

  return {'customer.givenName':field('givenName',3,48),'customer.middleName':field('middleName',2,50),'customer.surname':field('surname',3,48),'customer.ip':ip,'customer.merchantCustomerId':createHash('sha256').update(userId).digest('hex').slice(0,16),'customer.email':email,'customer.identificationDocType':'IDCARD','customer.identificationDocId':documentId,'customer.phone':field('phone',7,25,/^[+0-9 ()-]+$/),'billing.street1':field('billingStreet',1,100),'billing.country':field('billingCountry',2,2,/^[A-Z]{2}$/),'shipping.street1':field('shippingStreet',1,100),'shipping.country':field('shippingCountry',2,2,/^[A-Z]{2}$/),'cart.items[0].name':`Cortexa ${plan}`,'cart.items[0].description':`${period} SaaS subscription`,'cart.items[0].price':datafastAmount(netCents),'cart.items[0].quantity':'1','customParameters[SHOPPER_ECI]':'0103910','customParameters[SHOPPER_PSERV]':'17913101','customParameters[SHOPPER_VERSIONDF]':'2','risk.parameters[USER_DATA2]':merchant};
}
