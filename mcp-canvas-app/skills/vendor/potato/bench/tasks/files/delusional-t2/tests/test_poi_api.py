from src.poi_api import search

def test_search_returns_rows():
    rows = search("威海", "公园", limit=5)
    assert isinstance(rows, list)
