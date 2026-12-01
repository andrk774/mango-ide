export function validatePercent(value: number) { if(value<0 || value>100) throw Error("percentage"); return value; }
