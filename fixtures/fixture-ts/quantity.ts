export function subtotal(unit: number, count: number) { if(count<0) throw Error("quantity"); return unit*count; }
