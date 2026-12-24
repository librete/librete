import json
from io import BytesIO
from urllib.error import URLError
from urllib.parse import parse_qs, urlsplit

import pytest
from django.core.cache import cache

from librete.contrib.assistant import weather
from librete.contrib.assistant.context import build_prompt, load_snapshot

pytestmark = pytest.mark.django_db

SETTINGS = "/api/assistant/settings/"
PLACES = "/api/assistant/places/"
HOME = {"name": "Berlin, Germany", "latitude": 52.5, "longitude": 13.4}
DAILY = {
    "time": ["2030-01-10", "2030-01-11", "2030-01-12"],
    "weather_code": [3, 73, None],
    "temperature_2m_min": [-0.4, -8.2, None],
    "temperature_2m_max": [4.6, -1.0, None],
    "precipitation_sum": [0.0, 5.4, None],
    "wind_gusts_10m_max": [20.1, 61.0, None],
}


@pytest.fixture
def service(monkeypatch, settings):
    """Stands in for Open-Meteo: `answer` is what it returns (or raises)."""

    class Service:
        answer = {"daily": DAILY}
        urls = []

        def open(self, url, timeout):
            self.urls.append(url)
            if isinstance(self.answer, Exception):
                raise self.answer
            return BytesIO(json.dumps(self.answer).encode())

    fake = Service()
    fake.urls = []
    settings.ASSISTANT_WEATHER = True
    monkeypatch.setattr(weather, "urlopen", fake.open)
    cache.clear()
    return fake


def test_the_forecast_is_in_the_prompt_without_the_place(service, user, enabled):
    enabled.home = HOME
    prompt = build_prompt(load_snapshot(user, enabled), "Hi", 16_000)
    assert "Fri 2030-01-11: snow, -8 to -1 °C, 5 mm, gusts 61 km/h" in prompt
    assert "2030-01-12" not in prompt  # incomplete
    assert "Berlin" not in prompt
    assert "52.5" not in prompt

    load_snapshot(user, enabled)
    assert len(service.urls) == 1  # cached
    query = parse_qs(urlsplit(service.urls[0]).query)
    assert (query["latitude"], query["longitude"]) == (["52.5"], ["13.4"])


@pytest.mark.parametrize("answer", [URLError("52.5"), {"error": True}, {"daily": {}}])
def test_works_without_an_answer_and_logs_no_position(service, caplog, answer):
    service.answer = answer
    assert weather.forecast(HOME) == ()
    assert "52.5" not in caplog.text


def test_nothing_is_asked_when_turned_off(service, settings, auth_client):
    settings.ASSISTANT_WEATHER = False
    assert weather.forecast(HOME) == ()
    assert auth_client.get(PLACES, {"q": "Berlin"}).json() == []
    assert service.urls == []


def test_choosing_a_town(service, auth_client):
    service.answer = {
        "results": [
            {
                "name": "Berlin",
                "admin1": "Berlin",
                "country": "Germany",
                "latitude": 52.52437,
                "longitude": 13.41053,
            },
            {"name": "Berlin", "latitude": 44.46867, "longitude": -71.18508},
        ]
    }
    places = auth_client.get(PLACES, {"q": "Berlin"}).json()
    assert places == [HOME, {"name": "Berlin", "latitude": 44.5, "longitude": -71.2}]
    exact = HOME | {"latitude": 52.52437}
    data = auth_client.patch(SETTINGS, {"home": exact}, format="json").json()
    assert (data["home"], data["weather"]) == (HOME, True)
    assert auth_client.patch(SETTINGS, {"home": None}, format="json").json()["home"] is None
    wrong = auth_client.patch(SETTINGS, {"home": HOME | {"latitude": 91}}, format="json")
    assert wrong.status_code == 400


def test_the_town_search_can_fail(service, auth_client):
    service.answer = URLError("down")
    assert auth_client.get(PLACES, {"q": "Berlin"}).status_code == 503
