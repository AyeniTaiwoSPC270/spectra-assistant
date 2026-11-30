const WEATHER = {
  0: "Clear sky",
  1: "Mainly clear",
  2: "Partly cloudy",
  3: "Overcast",
  45: "Fog",
  48: "Freezing fog",
  51: "Light drizzle",
  53: "Drizzle",
  55: "Heavy drizzle",
  61: "Light rain",
  63: "Rain",
  65: "Heavy rain",
  66: "Freezing rain",
  67: "Heavy freezing rain",
  71: "Light snow",
  73: "Snow",
  75: "Heavy snow",
  77: "Snow grains",
  80: "Light showers",
  81: "Showers",
  82: "Heavy showers",
  85: "Snow showers",
  86: "Heavy snow showers",
  95: "Thunderstorm",
  96: "Thunderstorm with hail",
  99: "Severe thunderstorm with hail",
};

async function getJson(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(9000) });
  if (!response.ok) throw new Error(`weather service said ${response.status}`);
  return response.json();
}

export default {
  name: "weather",
  description: "Current weather and a three-day outlook for a city",
  category: "Utility",
  usage: "weather <city>",
  execute: async (sock, msg, args, mellow = {}) => {
    const { chatID } = mellow;
    const place = args.join(" ").trim();
    if (!place) {
      return sock.sendMessage(chatID, { text: "Usage: .weather <city>, e.g. .weather Lagos." });
    }
    try {
      const found = await getJson(
        `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(place)}&count=1&language=en&format=json`,
      );
      const city = found?.results?.[0];
      if (!city) {
        return sock.sendMessage(chatID, { text: `I couldn't find a place called ${place}.` });
      }
      const data = await getJson(
        `https://api.open-meteo.com/v1/forecast?latitude=${city.latitude}&longitude=${city.longitude}` +
          "&current=temperature_2m,relative_humidity_2m,apparent_temperature,precipitation,weather_code,wind_speed_10m" +
          "&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=auto&forecast_days=3",
      );
      const current = data.current;
      const where = [city.name, city.country].filter(Boolean).join(", ");
      const lines = [
        `*${where}*`,
        `${WEATHER[current.weather_code] || "Weather"} · ${Math.round(current.temperature_2m)}°C (feels like ${Math.round(current.apparent_temperature)}°C)`,
        `Humidity ${current.relative_humidity_2m}% · Wind ${Math.round(current.wind_speed_10m)} km/h · Rain now ${current.precipitation} mm`,
        "",
        "*Next days*",
      ];
      for (let i = 0; i < (data.daily?.time?.length || 0); i += 1) {
        lines.push(
          `${data.daily.time[i]}: ${Math.round(data.daily.temperature_2m_min[i])}–${Math.round(data.daily.temperature_2m_max[i])}°C, rain chance ${data.daily.precipitation_probability_max[i]}%`,
        );
      }
      await sock.sendMessage(chatID, { text: lines.join("\n") });
    } catch (error) {
      console.error("weather error:", error);
      await sock.sendMessage(chatID, { text: "I couldn't reach the weather service just now. Try again in a minute." });
    }
  },
};
