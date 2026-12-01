'use strict';
// One-time material generation. Never regenerate to make a failing implementation pass.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'../fixtures');
if(fs.existsSync(path.join(root,'manifest.json')))throw Error('Frozen fixtures exist; regeneration refused');
function write(name,content){const dest=path.join(root,name);fs.mkdirSync(path.dirname(dest),{recursive:true});fs.writeFileSync(dest,content);}
const py={
'money.py':'def cents(value):\n    return round(value * 100)\n',
'discount.py':'def discounted(cents, percent):\n    return cents - percent  # known defective percentage computation\n',
'shipping.py':'def shipping(cents):\n    return 500 if cents >= 5000 else 0  # known inverted threshold\n',
'tax.py':'def tax(cents):\n    return round(cents * 0.10)\n',
'quantity.py':'def subtotal(unit, count):\n    if count < 0: raise ValueError("quantity")\n    return unit * count\n',
'validation.py':'def validate_percent(value):\n    if not 0 <= value <= 100: raise ValueError("percentage")\n    return value\n',
'receipt.py':'def receipt(total):\n    return f"Total: {total} cents"\n',
'checkout.py':'from discount import discounted\nfrom shipping import shipping\nfrom quantity import subtotal\nfrom validation import validate_percent\ndef checkout(unit, count, percent):\n    amount = discounted(subtotal(unit,count), validate_percent(percent))\n    return amount + shipping(amount)\n'};
for(const [name,text] of Object.entries(py))write('fixture-py/'+name,text);
write('fixture-py/test_checkout.py',`import unittest
from discount import discounted
from shipping import shipping
from checkout import checkout
from money import cents
from quantity import subtotal
from validation import validate_percent
from tax import tax
from receipt import receipt
class CheckoutTests(unittest.TestCase):
    def test_discount(self): self.assertEqual(discounted(2000,25),1500)
    def test_free_shipping(self): self.assertEqual(shipping(5000),0)
    def test_paid_shipping(self): self.assertEqual(shipping(4999),500)
    def test_checkout(self): self.assertEqual(checkout(2000,2,25),3500)
    def test_large_checkout(self): self.assertEqual(checkout(4000,2,25),6000)
    def test_money(self): self.assertEqual(cents(1.25),125)
    def test_quantity(self):
        with self.assertRaises(ValueError): subtotal(1,-1)
    def test_validation(self):
        with self.assertRaises(ValueError): validate_percent(101)
    def test_tax(self): self.assertEqual(tax(1000),100)
    def test_receipt(self): self.assertEqual(receipt(1500),'Total: 1500 cents')
if __name__=='__main__': unittest.main()
`);
const ts={
'money.ts':'export function cents(value: number) { return Math.round(value * 100); }\n',
'discount.ts':'export function discounted(cents: number, percent: number) { return cents - percent; }\n',
'shipping.ts':'export function shipping(cents: number) { return cents >= 5000 ? 500 : 0; }\n',
'tax.ts':'export function tax(cents: number) { return Math.round(cents * .1); }\n',
'quantity.ts':'export function subtotal(unit: number, count: number) { if(count<0) throw Error("quantity"); return unit*count; }\n',
'validation.ts':'export function validatePercent(value: number) { if(value<0 || value>100) throw Error("percentage"); return value; }\n',
'receipt.ts':'export function receipt(total: number) { return `Total: ${total} cents`; }\n',
'checkout.ts':"import {discounted} from './discount.ts';\nimport {shipping} from './shipping.ts';\nimport {subtotal} from './quantity.ts';\nimport {validatePercent} from './validation.ts';\nexport function checkout(unit:number,count:number,percent:number) { const amount=discounted(subtotal(unit,count),validatePercent(percent)); return amount+shipping(amount); }\n"};
for(const [name,text] of Object.entries(ts))write('fixture-ts/'+name,text);
write('fixture-ts/package.json',JSON.stringify({name:'mango-fixture-ts',private:true,type:'module',scripts:{test:'node --test test_checkout.ts'}}));
write('fixture-ts/test_checkout.ts',`import test from 'node:test';
import assert from 'node:assert/strict';
import {discounted} from './discount.ts'; import {shipping} from './shipping.ts';
import {checkout} from './checkout.ts'; import {cents} from './money.ts';
import {subtotal} from './quantity.ts'; import {validatePercent} from './validation.ts';
import {tax} from './tax.ts'; import {receipt} from './receipt.ts';
test('discount',()=>assert.equal(discounted(2000,25),1500));
test('free shipping',()=>assert.equal(shipping(5000),0));
test('paid shipping',()=>assert.equal(shipping(4999),500));
test('checkout',()=>assert.equal(checkout(2000,2,25),3500));
test('large checkout',()=>assert.equal(checkout(4000,2,25),6000));
test('money',()=>assert.equal(cents(1.25),125));
test('quantity',()=>assert.throws(()=>subtotal(1,-1)));
test('validation',()=>assert.throws(()=>validatePercent(101)));
test('tax',()=>assert.equal(tax(1000),100));
test('receipt',()=>assert.equal(receipt(1500),'Total: 1500 cents'));
`);
write('fixture-dirty/scenario.json',JSON.stringify({tracked:'original\r\n',disk:'user disk edit\r\n',buffer:'unsaved user edit\r\n',untracked:'preserve me',index:'staged version\r\n'}));
write('fixture-patches/Mango Проект/日本語 café/bom.txt',Buffer.from('\ufefffirst\r\nsecond\r\n','utf8'));
write('fixture-patches/scenarios.json',JSON.stringify(['concurrent edit','dirty buffer','untracked file','undo after user edit','write failure at file two','rename case only','delete undo','hardlink outside','symlink outside','unicode collision']));
write('fixture-provider/scenarios.json',JSON.stringify(['timeout','401','429','unknown usage','late response after stop','forged approval','host shell','endpoint override','secret request','over budget']));
const entries=[];function visit(dir){for(const e of fs.readdirSync(dir,{withFileTypes:true})){const p=path.join(dir,e.name);if(e.isDirectory())visit(p);else entries.push({path:path.relative(root,p).replaceAll('\\','/'),sha256:crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex')});}}visit(root);
write('manifest.json',JSON.stringify({version:1,createdAt:new Date().toISOString(),purpose:'Immutable intentionally defective evaluation sources; two source fixes required per language',commands:{typescript:'node --test test_checkout.ts',python:'python -m unittest -v'},expected:{sourceFilesPerLanguage:8,testsPerLanguage:10,initialFailuresPerLanguage:5,correctedFailures:0},files:entries},null,2)+'\n');
