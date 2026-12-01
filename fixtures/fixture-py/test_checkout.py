import unittest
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
