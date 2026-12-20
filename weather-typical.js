/**
 * DRIVE THIS - Typical weather for a date
 * Version: 1.1.0 (2026-12-20)
 * 1.1.0: sun from 70 % sunshine (was 60 %); new DTDayWeather() for the
 *        real weather on a past day (past events)
 *
 * Used by the map drawer and the event pages for events that are too far
 * ahead for a forecast. One source, so both always show the same thing.
 *
 * How it works (Open-Meteo archive, no key):
 *  - the same date in each of the last three years
 *  - temperature: mean of (daily max + daily min) / 2
 *  - icon: each year is classed by what a visitor would have seen,
 *    not by the daily weather code (that code is the worst moment of
 *    the day, so one short shower made a sunny day a rain day):
 *      snow      max temp <= 1 °C and >= 1 mm
 *      rain      >= 5 mm and sunshine < 40 % of daylight
 *      sun-rain  >= 5 mm and sunshine >= 40 %
 *      sun       sunshine >= 70 %
 *      sun-cloud sunshine >= 30 %
 *      clouds    otherwise
 *    The class that two or three years share wins. If all three
 *    differ, the middle one on the scale sun > sun-cloud > clouds >
 *    sun-rain > rain > snow is taken.
 *
 * window.DTTypicalWeather(lat, lng, date) -> Promise<{ temp, icon } | null>
 * window.DTDayWeather(lat, lng, date)     -> Promise<{ temp, icon } | null>
 *   the real weather on that day (same classes), for past events.
 *   The archive can lag a few days, so a very recent day may give null.
 * icon is one of: sun, sun-cloud, clouds, sun-rain, rain, snow
 */
(function () {
  if (window.DTTypicalWeather) return;

  const ORDER = ['sun', 'sun-cloud', 'clouds', 'sun-rain', 'rain', 'snow'];
  const cache = {};

  function classify(sunShare, rain, tmax) {
    if (tmax != null && tmax <= 1 && rain >= 1) return 'snow';
    if (rain >= 5) return sunShare >= 0.4 ? 'sun-rain' : 'rain';
    if (sunShare >= 0.7) return 'sun';
    if (sunShare >= 0.3) return 'sun-cloud';
    return 'clouds';
  }

  function pick(classes) {
    const count = {};
    classes.forEach(c => { count[c] = (count[c] || 0) + 1; });
    let best = null;
    for (const c of classes) if (count[c] >= 2) { best = c; break; }
    if (best) return best;
    const sorted = classes.slice().sort((a, b) => ORDER.indexOf(a) - ORDER.indexOf(b));
    return sorted[Math.floor(sorted.length / 2)];
  }

  async function load(lat, lng, date) {
    const pd = n => String(n).padStart(2, '0');
    const md = `${pd(date.getMonth() + 1)}-${pd(date.getDate())}`;
    const cy = new Date().getFullYear();
    const years = [cy - 1, cy - 2, cy - 3];
    const r = await fetch(
      `https://archive-api.open-meteo.com/v1/archive?latitude=${lat}&longitude=${lng}` +
      `&start_date=${years[2]}-${md}&end_date=${years[0]}-${md}` +
      `&daily=temperature_2m_max,temperature_2m_min,sunshine_duration,daylight_duration,precipitation_sum` +
      `&timezone=auto`
    );
    if (!r.ok) return null;
    const d = (await r.json()).daily;
    if (!d || !d.time) return null;

    const wanted = years.map(y => `${y}-${md}`);
    let ts = 0, ct = 0;
    const classes = [];
    d.time.forEach((t, i) => {
      if (!wanted.includes(t)) return;
      const tmax = d.temperature_2m_max[i], tmin = d.temperature_2m_min[i];
      const avg = (tmax + tmin) / 2;
      if (!isNaN(avg)) { ts += avg; ct++; }
      const sun = d.sunshine_duration[i], day = d.daylight_duration[i];
      const rain = d.precipitation_sum[i];
      if (sun == null || !day || rain == null) return;
      classes.push(classify(sun / day, rain, tmax));
    });
    if (!ct) return null;
    return { temp: Math.round(ts / ct), icon: classes.length ? pick(classes) : 'sun' };
  }

  async function loadDay(lat, lng, date) {
    const pd = n => String(n).padStart(2, '0');
    const ymd = `${date.getFullYear()}-${pd(date.getMonth() + 1)}-${pd(date.getDate())}`;
    const r = await fetch(
      `https://archive-api.open-meteo.com/v1/archive?latitude=${lat}&longitude=${lng}` +
      `&start_date=${ymd}&end_date=${ymd}` +
      `&daily=temperature_2m_max,temperature_2m_min,sunshine_duration,daylight_duration,precipitation_sum` +
      `&timezone=auto`
    );
    if (!r.ok) return null;
    const d = (await r.json()).daily;
    if (!d || !d.time || !d.time.length) return null;
    const tmax = d.temperature_2m_max[0], tmin = d.temperature_2m_min[0];
    const sun = d.sunshine_duration[0], day = d.daylight_duration[0], rain = d.precipitation_sum[0];
    if (tmax == null || tmin == null) return null;
    const icon = (sun == null || !day || rain == null) ? 'sun' : classify(sun / day, rain, tmax);
    return { temp: Math.round((tmax + tmin) / 2), icon };
  }

  window.DTDayWeather = function (lat, lng, date) {
    const d = date instanceof Date ? date : new Date(date);
    if (!lat || !lng || isNaN(d)) return Promise.resolve(null);
    const key = `day:${(+lat).toFixed(3)},${(+lng).toFixed(3)},${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
    if (!cache[key]) cache[key] = loadDay(lat, lng, d).catch(() => null);
    return cache[key];
  };

  window.DTTypicalWeather = function (lat, lng, date) {
    const d = date instanceof Date ? date : new Date(date);
    if (!lat || !lng || isNaN(d)) return Promise.resolve(null);
    const key = `${(+lat).toFixed(3)},${(+lng).toFixed(3)},${d.getMonth()}-${d.getDate()}`;
    if (!cache[key]) cache[key] = load(lat, lng, d).catch(() => null);
    return cache[key];
  };
})();
