def format_phone(phone: str) -> str:
    """把 11 位手机号格式化成 138-****-1234。"""
    digits = "".join(ch for ch in phone if ch.isdigit())
    if len(digits) != 11:
        raise ValueError("phone must be 11 digits")
    return f"{digits[:3]}-****-{digits[-4:]}"


def format_amount(value: float) -> str:
    return f"{value:,.2f}"
