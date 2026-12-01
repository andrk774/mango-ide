'use strict';
// Original geometric Mango mark. No third-party artwork or fonts.
const fs=require('node:fs'),path=require('node:path'),zlib=require('node:zlib');
function crc(buffer){let c=0xffffffff;for(const b of buffer){c^=b;for(let n=0;n<8;n++)c=(c>>>1)^((c&1)?0xedb88320:0);}return(c^0xffffffff)>>>0;}
function chunk(type,data){const b=Buffer.alloc(data.length+12);b.writeUInt32BE(data.length);b.write(type,4);data.copy(b,8);b.writeUInt32BE(crc(b.subarray(4,-4)),b.length-4);return b;}
function png(size){const rows=Buffer.alloc(size*(size*4+1));for(let y=0;y<size;y++)for(let x=0;x<size;x++){const a=x/size,b=y/size;let color=[0,0,0,0];if(((a-.49)/.30)**2+((b-.58)/.33)**2<1)color=[255,143,56,255];if(((a-.64)/.23)**2+((b-.22)/.09)**2<1)color=[73,162,111,255];const o=y*(size*4+1)+x*4+1;Buffer.from(color).copy(rows,o);}const h=Buffer.alloc(13);h.writeUInt32BE(size);h.writeUInt32BE(size,4);h[8]=8;h[9]=6;return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',h),chunk('IDAT',zlib.deflateSync(rows)),chunk('IEND',Buffer.alloc(0))]);}
const source=path.resolve(process.argv[2]||'vendor/code-oss');
const root=path.resolve(__dirname,'../vendor');if(!source.startsWith(root+path.sep))throw Error('Expected isolated source');
const p=png(256),header=Buffer.alloc(22);header.writeUInt16LE(1,2);header.writeUInt16LE(1,4);header.writeUInt16LE(1,10);header.writeUInt16LE(32,12);header.writeUInt32LE(p.length,14);header.writeUInt32LE(22,18);
const mac=png(512),icns=Buffer.alloc(16);icns.write('icns');icns.writeUInt32BE(mac.length+16,4);icns.write('ic09',8);icns.writeUInt32BE(mac.length+8,12);
for(const [file,content] of [['resources/win32/code.ico',Buffer.concat([header,p])],['resources/linux/code.png',png(512)],['resources/darwin/code.icns',Buffer.concat([icns,mac])]]){const target=path.join(source,file);if(!fs.existsSync(path.dirname(target)))throw Error('Missing resource path '+file);fs.writeFileSync(target,content);}
console.log('Generated original Mango ICO/PNG/ICNS resources');
