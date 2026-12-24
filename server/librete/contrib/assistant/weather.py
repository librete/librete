"""Forecasts from Open-Meteo (free for non-commercial use, attribution required).

Only a rounded position is sent, never anything about the user, and it is never logged.
"""

import json
import logging
from datetime import date
from urllib.parse import urlencode
from urllib.request import urlopen

from django.conf import settings
from django.core.cache import cache

logger = logging.getLogger(__name__)

FORECAST_URL = "https://api.open-meteo.com/v1/forecast"
PLACES_URL = "https://geocoding-api.open-meteo.com/v1/search"
DAYS = 14
TIMEOUT = 10
CACHE_SECONDS = 6 * 60 * 60
# One decimal is about 10 km: enough for a forecast, too coarse to be an address.
PRECISION = 1

# The first code (WMO 4677) of each kind of weather.
KINDS = (
    (0, "clear"),
    (1, "cloudy"),
    (45, "fog"),
    (51, "drizzle"),
    (56, "freezing drizzle"),
    (61, "rain"),
    (66, "freezing rain"),
    (71, "snow"),
    (80, "rain showers"),
    (85, "snow showers"),
    (95, "thunderstorm"),
)


class WeatherUnavailable(Exception):
    pass


def _get(url, params):
    try:
        with urlopen(f"{url}?{urlencode(params)}", timeout=TIMEOUT) as response:  # noqa: S310
            return json.load(response)
    except (OSError, ValueError) as error:
        # The URL has the position in it.
        logger.warning("Open-Meteo request failed: %s", type(error).__name__)
        raise WeatherUnavailable from None


def find_places(query, language):
    """Towns matching the query: [{"name", "latitude", "longitude"}]."""
    data = _get(PLACES_URL, {"name": query, "count": 8, "language": language})
    return [
        {
            "name": ", ".join(
                dict.fromkeys(
                    filter(None, (place["name"], place.get("admin1"), place.get("country")))
                )
            ),
            "latitude": round(place["latitude"], PRECISION),
            "longitude": round(place["longitude"], PRECISION),
        }
        for place in data.get("results", [])
    ]


def forecast(home):
    """One line per day for the prompt; empty without a home or when there is no answer."""
    if not home or not settings.ASSISTANT_WEATHER:
        return ()
    position = {name: round(home[name], PRECISION) for name in ("latitude", "longitude")}
    key = "assistant-weather:{latitude}:{longitude}".format(**position)
    lines = cache.get(key)
    if lines is None:
        try:
            lines = _lines(
                _get(
                    FORECAST_URL,
                    position
                    | {
                        "daily": "weather_code,temperature_2m_min,temperature_2m_max,"
                        "precipitation_sum,wind_gusts_10m_max",
                        "timezone": "auto",
                        "forecast_days": DAYS,
                    },
                )
            )
        except (WeatherUnavailable, KeyError, TypeError, ValueError):
            return ()
        cache.set(key, lines, CACHE_SECONDS)
    return lines


def _lines(data):
    daily = data["daily"]
    days = zip(
        daily["time"],
        daily["weather_code"],
        daily["temperature_2m_min"],
        daily["temperature_2m_max"],
        daily["precipitation_sum"],
        daily["wind_gusts_10m_max"],
        strict=True,
    )
    # The last days can be incomplete.
    return tuple(_line(*day) for day in days if None not in day)


def _line(day, code, low, high, rain, gusts):
    kind = next(name for first, name in reversed(KINDS) if code >= first)
    return (
        f"{date.fromisoformat(day):%a %Y-%m-%d}: {kind}, {low:.0f} to {high:.0f} °C, "
        f"{rain:.0f} mm, gusts {gusts:.0f} km/h"
    )
