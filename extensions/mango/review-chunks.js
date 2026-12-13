'use strict';
const lines = value => value.match(/[^\n]*\n|[^\n]+$/g)||[];
function chunks(before, after) {
  const a=lines(before),b=lines(after);
  if(before===after) return [];
  // Bound memory for generated/minified files; retain an honest whole-file choice.
  if(a.length*b.length>1000000) return [{start:0,end:a.length,before,after,wholeFile:true}];
  const table=Array.from({length:a.length+1},()=>new Uint32Array(b.length+1));
  for(let i=a.length-1;i>=0;i--) for(let j=b.length-1;j>=0;j--) table[i][j]=a[i]===b[j]?1+table[i+1][j+1]:Math.max(table[i+1][j],table[i][j+1]);
  const result=[];let i=0,j=0,current;
  const close=()=>{if(current){current.end=i;current.before=a.slice(current.start,i).join('');result.push(current);current=null;}};
  while(i<a.length||j<b.length) {
    if(i<a.length&&j<b.length&&a[i]===b[j]) {close();i++;j++;continue;}
    current??={start:i,after:''};
    if(j<b.length&&(i===a.length||table[i][j+1]>=table[i+1][j])) current.after+=b[j++]; else i++;
  }
  close();return result;
}
function selectChunks(before, changes, selected) {
  if(!Array.isArray(selected)||selected.some(i=>!Number.isInteger(i)||i<0||i>=changes.length)||new Set(selected).size!==selected.length) throw Error('Invalid selected changes');
  const a=lines(before);let end=0,text='';
  for(const i of [...selected].sort((a,b)=>a-b)) {const c=changes[i];if(c.start<end||a.slice(c.start,c.end).join('')!==c.before) throw Error('Stale selected change');text+=a.slice(end,c.start).join('')+c.after;end=c.end;}
  return text+a.slice(end).join('');
}
module.exports={chunks,selectChunks};
