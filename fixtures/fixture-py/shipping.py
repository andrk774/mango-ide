def shipping(cents):
    return 500 if cents >= 5000 else 0  # known inverted threshold
