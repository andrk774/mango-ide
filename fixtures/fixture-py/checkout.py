from discount import discounted
from shipping import shipping
from quantity import subtotal
from validation import validate_percent
def checkout(unit, count, percent):
    amount = discounted(subtotal(unit,count), validate_percent(percent))
    return amount + shipping(amount)
