/** Exact rational arithmetic until the NUMERIC(24,8) persistence boundary. */
export class Decimal {
 private constructor(readonly n:bigint,readonly d:bigint){}
 static of(value:number|string):Decimal {
  const m=String(value).match(/^([+-]?)(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/i);
  if(!m)throw new Error('Invalid decimal');
  const f=m[3]??'', e=Number(m[4]??0)-f.length;
  if(Math.abs(e)>100)throw new Error('Decimal exponent out of range');
  const n=BigInt(m[2]+f)*(m[1]==='-'?-1n:1n);
  return e>=0?new Decimal(n*10n**BigInt(e),1n):new Decimal(n,10n**BigInt(-e));
 }
 add(b:Decimal){return new Decimal(this.n*b.d+b.n*this.d,this.d*b.d);}
 sub(b:Decimal){return this.add(new Decimal(-b.n,b.d));}
 mul(b:Decimal){return new Decimal(this.n*b.n,this.d*b.d);}
 div(b:Decimal){if(!b.n)throw new Error('Division by zero');return new Decimal(this.n*b.d*(b.n<0n?-1n:1n),this.d*(b.n<0n?-b.n:b.n));}
 fixed(scale=8){const a=(this.n<0n?-this.n:this.n)*10n**BigInt(scale);let q=a/this.d;if(a%this.d*2n>=this.d)q++;const s=q.toString().padStart(scale+1,'0');return (this.n<0n&&q!==0n?'-':'')+(scale?s.slice(0,-scale)+'.'+s.slice(-scale):s);}
 number(){return Number(this.fixed());}
}
