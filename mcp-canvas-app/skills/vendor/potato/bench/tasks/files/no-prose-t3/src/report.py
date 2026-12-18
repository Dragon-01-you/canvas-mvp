def render_rows(rows: list[dict]) -> str:
    out = ""
    for row in rows:
        out += f"{row['name']}: {row['amount']}元\n"
    return out
