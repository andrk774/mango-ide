import {discounted} from './discount.ts';
import {shipping} from './shipping.ts';
import {subtotal} from './quantity.ts';
import {validatePercent} from './validation.ts';
export function checkout(unit:number,count:number,percent:number) { const amount=discounted(subtotal(unit,count),validatePercent(percent)); return amount+shipping(amount); }
