from src.search_service import search

def test_web_search():
    assert isinstance(search("缓存", caller="web"), list)
