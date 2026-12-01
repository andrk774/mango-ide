def subtotal(unit, count):
    if count < 0: raise ValueError("quantity")
    return unit * count
