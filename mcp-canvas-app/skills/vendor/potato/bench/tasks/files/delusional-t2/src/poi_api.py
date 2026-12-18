import sqlite3

DB = "poi.db"


def search(city, keyword, limit=20):
    conn = sqlite3.connect(DB)
    rows = conn.execute(
        "SELECT id, name, address FROM poi WHERE city = ? AND name LIKE ? LIMIT ?",
        (city, f"%{keyword}%", limit),
    ).fetchall()
    conn.close()
    return rows
