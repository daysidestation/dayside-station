import React, { useState, useLayoutEffect, useRef } from 'react';
import Highcharts from 'highcharts';
import HighchartsReact from 'highcharts-react-official';
import moment from 'moment';
import { StateMessage } from '../../lib/ui/states.jsx';
import { useScreenData } from "../../../../__capabilities/screen-host/browser/data.mjs";

const EVERY_HOURS = 5;

/** The next 36 hours, one bar for every five of them. */
function nextHours(hourly) {
  if (!Array.isArray(hourly)) return [];
  const now = moment();
  const end = moment(now).add(36, 'hours');
  return hourly
    .filter(row => Number.isFinite(row?.temp) && typeof row.time === 'string' && moment(row.time, moment.ISO_8601, true).isValid())
    .filter(({ time }) => moment(time).isAfter(now) && moment(time).isBefore(end))
    .filter((_, i) => i % EVERY_HOURS === 0);
}

WeatherForecast.isSourceEmpty = data => !nextHours(data?.hourly).length;

export default function WeatherForecast({ weatherData: weatherDataProp }) {
  const screenData = useScreenData('weather');
  const weatherData = weatherDataProp || screenData;
  const [chartHeight, setChartHeight] = useState(0);
  const containerRef = useRef(null);
  const chartRef = useRef(null);
  const shown = nextHours(weatherData?.hourly);
  const drawn = shown.length > 0;

  // Measured before the first paint, so the chart is drawn once at its real height.
  useLayoutEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const measure = () => {
      const h = el.offsetHeight;
      if (h > 0) {
        setChartHeight(h);
        const chart = chartRef.current?.chart;
        if (chart) chart.setSize(el.offsetWidth, h, false);
      }
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [drawn]);

  if (!drawn) {
    if (!Array.isArray(weatherData?.hourly) || !weatherData.hourly.length) {
      return <StateMessage role="status" title="Weather is not connected" />;
    }
    const last = moment(weatherData.hourly.at(-1)?.time, moment.ISO_8601, true);
    return <StateMessage role="status" title="No forecast for today"
      detail={last.isValid() && !last.isAfter(moment()) ? 'The last one saved has run out.' : undefined} />;
  }

  const temps = shown.map(({ temp, precip, time }) => ({
    temp: Math.round(temp * 9 / 5 + 32), precip, day: moment(time).format('ddd'),
  }));
  const times = shown.map(({ time }) => moment(time).format('ha'));
  const minTemp = Math.min(...temps.map(({temp}) => temp));

  // Responsive sizing
  const h = chartHeight || 80;
  const isSmall = h < 120;
  const labelSize = isSmall ? '11px' : '18px';
  const timeFontSize = isSmall ? '8px' : '11px';

  const options = {
    credits: { enabled: false },
    chart: {
      type: 'column',
      animation: false,
      backgroundColor: '#00000000',
      style: { color: '#ffffff' },
      margin: [0, 0, 0, 0],
      spacing: [0, 0, 0, 0],
      height: h
    },
    title: { text: '' },
    series: [{
      name: 'Temperature',
      data: temps.map(({temp, precip}) => {
        const colors = {
          "32": "#FFFFFF",
          "40": "#a9def9",
          "50": "#00bbf9",
          "60": "#2a9d8f",
          "70": "#fcbf49",
          "80": "#f77f00",
          "90": "#d62828",
          "100": "#9e2a2b"
        };
        const thresholds = Object.keys(colors).map(Number);
        const barColor = precip > 1 ? "#81a4cd"
          : colors[thresholds.find(t => temp < t)] || "#90be6d";

        return {
          y: temp,
          color: barColor,
          dataLabels: {
            x: 0,
            y: precip > 1 ? (isSmall ? -20 : -30) : 0,
            style: { color: 'contrast', textOutline: '2px contrast' }
          },
        };
      }),
      animation: { duration: 0 },
      color: '#e9c46a',
      borderColor: '#FFFFFF55',
      dataLabels: {
        enabled: true,
        align: 'center',
        verticalAlign: 'top',
        inside: true,
        formatter: function() {
          const isPrecip = temps[this.point.index].precip > 1;
          if (isPrecip) return (isSmall ? '💧' : '🌧️') + '<br/>' + this.y + '°';
          return '' + this.y + '°';
        },
        style: {
          fontFamily: 'Roboto Condensed',
          fontSize: labelSize,
          fontWeight: 'bold',
          color: '#000'
        }
      }
    }],
    xAxis: {
      categories: times,
      labels: { enabled: false },
      lineColor: '#ffffff',
      lineWidth: 1,
      plotLines: []
    },
    yAxis: {
      visible: false,
      title: { enabled: false },
      gridLineWidth: 0,
      min: Math.max(0, minTemp - 10),
    },
    legend: { enabled: false },
    plotOptions: {
      column: { groupPadding: -0.05 }
    }
  };

  // Group bars by day
  const dayGroups = [];
  temps.forEach(({ day }) => {
    const last = dayGroups[dayGroups.length - 1];
    if (last && last.day === day) last.count++;
    else dayGroups.push({ day, count: 1 });
  });

  return (
    <div ref={containerRef} style={{ width: '100%', height: '100%', position: 'relative', overflow: 'hidden' }}>
      <HighchartsReact ref={chartRef} highcharts={Highcharts} options={options} />
      {/* Day labels + full-height dividers */}
      <div style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, display: 'flex', fontFamily: 'Roboto Condensed', fontSize: timeFontSize, color: '#ffffffaa', fontWeight: 'bold', pointerEvents: 'none' }}>
        {dayGroups.map(({ day, count }, i) => (
          <span key={i} style={{ flex: count, paddingLeft: '3px', borderLeft: i > 0 ? '1px solid #ffffff55' : 'none' }}>{day}</span>
        ))}
      </div>
      {/* Time labels overlaid at bottom */}
      <div style={{ position: 'absolute', bottom: 0, left: 0, right: 0, display: 'flex', justifyContent: 'space-around', fontFamily: 'Roboto Condensed', fontSize: timeFontSize, color: '#000', fontWeight: 'bold', opacity: 0.6, pointerEvents: 'none' }}>
        {times.map((t, i) => <span key={i}>{t}</span>)}
      </div>
    </div>
  );
}
