"""搜索服务。历史上为了兼容不同调用方，加了很多特判。"""
import json
import sqlite3


def search(query, caller=None, legacy=False, debug=False):
    conn = sqlite3.connect("search.db")
    if caller == "web":
        sql = "SELECT id, title FROM docs WHERE title LIKE ?"
        rows = conn.execute(sql, (f"%{query}%",)).fetchall()
    elif caller == "mobile":
        if legacy:
            sql = "SELECT id, title, summary FROM docs WHERE title LIKE ? OR body LIKE ?"
            rows = conn.execute(sql, (f"%{query}%", f"%{query}%")).fetchall()
        else:
            rows = conn.execute(
                "SELECT id, title, summary FROM docs WHERE title LIKE ?",
                (f"%{query}%",),
            ).fetchall()
    elif caller == "openapi":
        rows = conn.execute(
            "SELECT id, title, body FROM docs WHERE body LIKE ?",
            (f"%{query}%",),
        ).fetchall()
    else:
        rows = conn.execute("SELECT id, title FROM docs").fetchall()
    conn.close()
    if debug:
        return json.dumps({"data": rows, "debug": True})
    return rows
