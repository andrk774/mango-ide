def validate_percent(value):
    if not 0 <= value <= 100: raise ValueError("percentage")
    return value
