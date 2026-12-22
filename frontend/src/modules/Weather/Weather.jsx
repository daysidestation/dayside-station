import { useState, useEffect, useCallback } from "react";
import moment from "moment-timezone";
import { aqiColor } from "./aqiColor.js";
import { StateMessage } from "../../lib/ui/states.jsx";
import { useWeatherNotice } from "./useWeatherNotice.js";
import { useScreenData } from "../../../../__capabilities/screen-host/browser/data.mjs";

const codes = {
  "0": {
    day: {
      description: "Sunny",
      icon: "sun"
    },
    night: {
      description: "Clear",
      icon: "moon"
    }
  },
  "1": {
    day: {
      description: "Mainly Sunny",
      icon: "sun"
    },
    night: {
      description: "Mainly Clear",
      icon: "moon"
    }
  },
  "2": {
    day: {
      description: "Partly Cloudy",
      icon: "partly-sunny"
    },
    night: {
      description: "Partly Cloudy",
      icon: "partly-clear"
    }
  },
  "3": {
    day: {
      description: "Cloudy",
      icon: "cloud"
    },
    night: {
      description: "Cloudy",
      icon: "cloud"
    }
  },
  "45": {
    day: {
      description: "Foggy",
      icon: "fog"
    },
    night: {
      description: "Foggy",
      icon: "fog"
    }
  },
  "48": {
    day: {
      description: "Rime Fog",
      icon: "fog"
    },
    night: {
      description: "Rime Fog",
      icon: "fog"
    }
  },
  "51": {
    day: {
      description: "Light Drizzle",
      icon: "showers"
    },
    night: {
      description: "Light Drizzle",
      icon: "showers"
    }
  },
  "53": {
    day: {
      description: "Drizzle",
      icon: "showers"
    },
    night: {
      description: "Drizzle",
      icon: "showers"
    }
  },
  "55": {
    day: {
      description: "Heavy Drizzle",
      icon: "showers"
    },
    night: {
      description: "Heavy Drizzle",
      icon: "showers"
    }
  },
  "56": {
    day: {
      description: "Light Freezing Drizzle",
      icon: "showers"
    },
    night: {
      description: "Light Freezing Drizzle",
      icon: "showers"
    }
  },
  "57": {
    day: {
      description: "Freezing Drizzle",
      icon: "showers"
    },
    night: {
      description: "Freezing Drizzle",
      icon: "showers"
    }
  },
  "61": {
    day: {
      description: "Light Rain",
      icon: "rain-day"
    },
    night: {
      description: "Light Rain",
      icon: "rain-night"
    }
  },
  "63": {
    day: {
      description: "Rain",
      icon: "rain-day"
    },
    night: {
      description: "Rain",
      icon: "rain-night"
    }
  },
  "65": {
    day: {
      description: "Heavy Rain",
      icon: "rain-day"
    },
    night: {
      description: "Heavy Rain",
      icon: "rain-night"
    }
  },
  "66": {
    day: {
      description: "Light Freezing Rain",
      icon: "rain-day"
    },
    night: {
      description: "Light Freezing Rain",
      icon: "rain-night"
    }
  },
  "67": {
    day: {
      description: "Freezing Rain",
      icon: "rain-day"
    },
    night: {
      description: "Freezing Rain",
      icon: "rain-night"
    }
  },
  "71": {
    day: {
      description: "Light Snow",
      icon: "snow"
    },
    night: {
      description: "Light Snow",
      icon: "snow"
    }
  },
  "73": {
    day: {
      description: "Snow",
      icon: "snow"
    },
    night: {
      description: "Snow",
      icon: "snow"
    }
  },
  "75": {
    day: {
      description: "Heavy Snow",
      icon: "snow"
    },
    night: {
      description: "Heavy Snow",
      icon: "snow"
    }
  },
  "77": {
    day: {
      description: "Snow Grains",
      icon: "snow"
    },
    night: {
      description: "Snow Grains",
      icon: "snow"
    }
  },
  "80": {
    day: {
      description: "Light Showers",
      icon: "showers"
    },
    night: {
      description: "Light Showers",
      icon: "showers"
    }
  },
  "81": {
    day: {
      description: "Showers",
      icon: "showers"
    },
    night: {
      description: "Showers",
      icon: "showers"
    }
  },
  "82": {
    day: {
      description: "Heavy Showers",
      icon: "showers"
    },
    night: {
      description: "Heavy Showers",
      icon: "showers"
    }
  },
  "85": {
    day: {
      description: "Light Snow Showers",
      icon: "snow"
    },
    night: {
      description: "Light Snow Showers",
      icon: "snow"
    }
  },
  "86": {
    day: {
      description: "Snow Showers",
      icon: "snow"
    },
    night: {
      description: "Snow Showers",
      icon: "snow"
    }
  },
  "95": {
    day: {
      description: "Thunderstorm",
      icon: "storm"
    },
    night: {
      description: "Thunderstorm",
      icon: "storm"
    }
  },
  "96": {
    day: {
      description: "Light Thunderstorms With Hail",
      icon: "storm"
    },
    night: {
      description: "Light Thunderstorms With Hail",
      icon: "storm"
    }
  },
  "99": {
    day: {
      description: "Thunderstorm With Hail",
      icon: "storm"
    },
    night: {
      description: "Thunderstorm With Hail",
      icon: "storm"
    }
  }
};

// Original weather symbols, drawn locally without external image requests.
function WeatherIcon({ icon, description }) {
  const sunny = ["sun", "partly-sunny", "rain-day"].includes(icon);
  const moonlit = ["moon", "partly-clear", "rain-night"].includes(icon);
  const clear = icon === "sun" || icon === "moon";

  return (
    <svg
      width="100"
      height="100"
      viewBox="0 0 64 64"
      role="img"
      aria-label={description}
      style={{ margin: "-2ex", display: "block" }}
    >
      <g transform={clear ? undefined : "translate(-6 -6) scale(0.8)"}>
        {sunny && (
          <g stroke="#f4b942" strokeWidth="2.5" strokeLinecap="round">
            <circle cx="32" cy="32" r="10" fill="#f4b942" />
            <path d="M32 13v5 M32 46v5 M13 32h5 M46 32h5 M19 19l4 4 M41 41l4 4 M19 45l4-4 M41 23l4-4" />
          </g>
        )}
        {moonlit && (
          <path
            d="M38 13a19 19 0 1 0 13 26C34 44 25 26 38 13Z"
            fill="#d9e5f6"
            stroke="#899cb8"
            strokeWidth="1.5"
          />
        )}
      </g>
      {!clear && (
        <path
          d="M18 40a8 8 0 0 1-2-16 12 12 0 0 1 23-3 10 10 0 1 1 8 19Z"
          transform={icon === "cloud" ? "translate(0 5)" : undefined}
          fill="#c3cedb"
          stroke="#8294a9"
          strokeWidth="1.5"
        />
      )}
      {["showers", "rain-day", "rain-night"].includes(icon) && (
        <path d="M23 45l-3 7 M33 45l-3 7 M43 45l-3 7" stroke="#4ba9ed" strokeWidth="3" strokeLinecap="round" />
      )}
      {icon === "fog" && (
        <path d="M15 45h34 M20 51h25" stroke="#a7b8c6" strokeWidth="2.5" strokeLinecap="round" />
      )}
      {icon === "snow" && (
        <g stroke="#8bbfe8" strokeWidth="1.7" strokeLinecap="round">
          <path d="M22 44v8 M18.5 46l7 4 M18.5 50l7-4" />
          <path d="M32 50v8 M28.5 52l7 4 M28.5 56l7-4" />
          <path d="M42 44v8 M38.5 46l7 4 M38.5 50l7-4" />
        </g>
      )}
      {icon === "storm" && (
        <path d="M33 38l-9 12h8l-3 9 13-14h-9l4-7Z" fill="#f4b942" stroke="#c38d1e" />
      )}
    </svg>
  );
}

export default function Weather({ weatherData: weatherDataProp }) {
  const screenData = useScreenData('weather');
  const weatherData = weatherDataProp || screenData;
  const celciusToFahrenheit = temp => Math.round(temp * 9 / 5 + 32);
  const isDaytime = () =>
    moment().isBetween(
      moment().startOf("day").hour(6),
      moment().startOf("day").hour(18)
    );

  const [currentWeather, setCurrentWeather] = useState({});
  const notice = useWeatherNotice(weatherData, !!weatherData?.current);

  const processWeatherData = useCallback((data) => {
    if (!data?.current) return;

    const { current } = data;
    const descdata = (codes[current.code]?.[isDaytime() ? "day" : "night"]) || {};
    const processedCurrent = {
      ...current,
      temp: celciusToFahrenheit(current.temp),
      feel: celciusToFahrenheit(current.feel),
      ...descdata
    };
    processedCurrent.aircolor = aqiColor(processedCurrent.aqi);
    setCurrentWeather(processedCurrent);
  }, []);

  useEffect(() => {
    if (weatherData) {
      processWeatherData(weatherData);
    }
  }, [weatherData, processWeatherData]);
  
  if (notice) return <StateMessage role="status" title={notice} />;

  if (currentWeather.temp == null || Number.isNaN(currentWeather.temp)) {
    return (
      <table style={{ width: "100%", marginTop: "-1.5rem", marginBottom: "-1rem" }}>
        <tbody>
          <tr>
            <td width="50%" style={{ padding: "1rem", textAlign: "center" }}>
              <div style={{ display: "flex", flexDirection: "column", alignItems: "center" }}>
                <div className="skeleton circle" style={{ width: '100px', height: '100px', margin: '-2ex' }} />
                <div className="skeleton text" style={{ width: '80px', height: '2.5rem', marginTop: '1rem' }} />
                <div className="skeleton text" style={{ width: '100px' }} />
              </div>
            </td>
            <td style={{ padding: "1rem", textAlign: "center" }}>
              <div style={{ display: "flex", flexDirection: "column", alignItems: "center" }}>
                <div className="skeleton circle" style={{ width: '3rem', height: '3rem' }} />
                <div className="skeleton text" style={{ width: '80px', marginTop: '0.5rem' }} />
                <div className="skeleton text" style={{ width: '60px', height: '3rem' }} />
              </div>
            </td>
          </tr>
        </tbody>
      </table>
    );
  }

  return (
    <table
      style={{
        width: "100%",
        textAlign: "center",
        fontSize: "1.2rem",
        lineHeight: "1",
        borderCollapse: "collapse",
        marginTop: "-1.5rem",
        marginBottom: "-1rem"
      }}
    >
      <tbody>
        <tr>
          <td style={{ padding: "1rem", border: "0", textAlign: "center" }} align="center" width={"50%"}>
            <div style={{ display: "flex", flexDirection: "column", alignItems: "center" }}>
              {currentWeather.icon && (
                <WeatherIcon icon={currentWeather.icon} description={currentWeather.description} />
              )}
              <div
                style={{
                  fontSize: "2.5rem",
                  fontWeight: "bold",
                  marginBottom: "0.2rem"
                }}
              >
                {currentWeather.temp}°
              </div>
              <div>{currentWeather.description}</div>
            </div>
          </td>
          <td style={{ padding: "1rem", border: "0 solid #ddd" }}>
            <div style={{ display: "flex", flexDirection: "column", alignItems: "center" }}>
              <span
                role="img"
                aria-label="Air Quality"
                style={{
                  width: "3rem",
                  height: "3rem",
                  borderRadius: "50%",
                  background: currentWeather.aircolor,
                  margin: "0 auto",
                  display: "block"
                }}
              />
              <div>Air Quality:</div>
              <div
                style={{
                  fontSize: "3rem",
                  fontWeight: "bold"
                }}
              >
                {Math.round(currentWeather.aqi)}
              </div>
            </div>
          </td>
        </tr>
      </tbody>
    </table>
  );
}
