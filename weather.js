// SPDX-License-Identifier: MIT
// Open-Meteo requests and parsing. No UI code, so this file can be tested
// with plain `gjs -m` and shared with prefs.js.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Soup from 'gi://Soup?version=3.0';
import Gettext from 'gettext';

// Translations (po/), for this file, extension.js and prefs.js. GNOME Shell binds the domain from
// metadata.json; without that (plain gjs) the English text is used.
export const {gettext: _} = Gettext.domain('ninozaur-weather');
// Marks text for translation where it is defined; _() translates it where it is shown.
const N_ = s => s;

Gio._promisify(Soup.Session.prototype, 'send_and_read_async');

const FORECAST_URL = 'https://api.open-meteo.com/v1/forecast';
const GEOCODING_URL = 'https://geocoding-api.open-meteo.com/v1/search';

export function newSession() {
    return new Soup.Session({timeout: 20, user_agent: 'gnome-shell-weather/1.0'});
}

export async function getJson(session, url, params, cancellable) {
    const query = Object.entries(params)
        .map(([k, v]) => `${k}=${GLib.uri_escape_string(String(v), null, false)}`)
        .join('&');
    const msg = Soup.Message.new('GET', `${url}?${query}`);
    const bytes = await session.send_and_read_async(msg, GLib.PRIORITY_DEFAULT, cancellable);
    const status = msg.get_status();
    if (status !== 200)
        throw new Error(_('Open-Meteo returned HTTP %s').replace('%s', status));
    return JSON.parse(new TextDecoder().decode(bytes.get_data()));
}

// imperial: °F and wind in mph; otherwise °C and km/h.
export async function fetchForecast(session, latitude, longitude, days, imperial, cancellable) {
    const json = await getJson(session, FORECAST_URL, {
        latitude,
        longitude,
        current: 'temperature_2m,weather_code,is_day',
        daily: 'weather_code,temperature_2m_max,temperature_2m_min,wind_speed_10m_max',
        timezone: 'auto',
        forecast_days: days,
        temperature_unit: imperial ? 'fahrenheit' : 'celsius',
        wind_speed_unit: imperial ? 'mph' : 'kmh',
    }, cancellable);
    return parseForecast(json);
}

export function parseForecast(json) {
    const c = json.current;
    const d = json.daily;
    // Dates are local to the location, as "YYYY-MM-DD".
    const today = c.time.slice(0, 10);
    return {
        current: {temperature: c.temperature_2m, code: c.weather_code, isDay: Boolean(c.is_day)},
        days: d.time.map((date, i) => ({
            date,
            isToday: date === today,
            code: d.weather_code[i],
            max: d.temperature_2m_max[i],
            min: d.temperature_2m_min[i],
            wind: d.wind_speed_10m_max[i], // the day's highest, km/h or mph
        })),
    };
}

// The desktop's language as two letters ("pl" from "pl_PL.UTF-8"), for place names; English if none.
function placeLanguage() {
    const lang = GLib.get_language_names().find(l => /^[a-z]{2}([_.@]|$)/.test(l));
    return lang ? lang.slice(0, 2) : 'en';
}

// Place search for the preferences window.
export async function searchPlaces(session, name, cancellable) {
    const json = await getJson(session, GEOCODING_URL, {name, count: 10, language: placeLanguage()}, cancellable);
    return (json.results ?? []).map(r => ({
        name: r.name,
        detail: [r.admin3, r.admin1, r.country].filter(Boolean).filter((v, i, a) => a.indexOf(v) === i).join(', '),
        latitude: r.latitude,
        longitude: r.longitude,
    }));
}

// WMO weather codes, as used by Open-Meteo.
const CODES = [
    [[0], N_('Clear sky'), 'clear'],
    [[1], N_('Mainly clear'), 'clear'],
    [[2], N_('Partly cloudy'), 'few-clouds'],
    [[3], N_('Overcast'), 'overcast'],
    [[45, 48], N_('Fog'), 'fog'],
    [[51, 53, 55], N_('Drizzle'), 'showers-scattered'],
    [[56, 57], N_('Freezing drizzle'), 'showers-scattered'],
    [[61], N_('Light rain'), 'showers'],
    [[63], N_('Rain'), 'showers'],
    [[65], N_('Heavy rain'), 'showers'],
    [[66, 67], N_('Freezing rain'), 'showers'],
    [[71], N_('Light snow'), 'snow'],
    [[73], N_('Snow'), 'snow'],
    [[75], N_('Heavy snow'), 'snow'],
    [[77], N_('Snow grains'), 'snow'],
    [[80, 81, 82], N_('Rain showers'), 'showers-scattered'],
    [[85, 86], N_('Snow showers'), 'snow'],
    [[95], N_('Thunderstorm'), 'storm'],
    [[96, 99], N_('Thunderstorm with hail'), 'storm'],
];

export function describe(code, isDay = true) {
    const entry = CODES.find(([codes]) => codes.includes(code));
    const [, text, icon] = entry ?? [null, N_('Unknown'), 'overcast'];
    const night = !isDay && (icon === 'clear' || icon === 'few-clouds');
    return {text: _(text), icon: `weather-${icon}${night ? '-night' : ''}-symbolic`};
}

export function formatTemperature(t) {
    // A real minus sign, and no "-0".
    const r = Math.round(t);
    return `${r < 0 ? '−' : ''}${Math.abs(r)}°`;
}

// Wind in words, from the Beaufort scale bands (km/h).
const WIND = [
    [2, N_('Calm')],
    [12, N_('Light')],
    [29, N_('Breezy')],
    [39, N_('Windy')],
    [56, N_('Strong')], // the old "near gale" band (50–61) is split at 56
    [89, N_('Gale')],
    [Infinity, N_('Storm')],
];

export function describeWind(speed, imperial = false) {
    const kmh = imperial ? speed * 1.609344 : speed;
    return _(WIND.find(([below]) => kmh < below)[1]);
}

export function dayName(days, index) {
    const day = days[index];
    if (day.isToday)
        return _('Today');
    if (days[index - 1]?.isToday)
        return _('Tomorrow');
    const [y, m, d] = day.date.split('-').map(Number);
    // In the desktop's language; capitalized, as some languages write day names in lower case.
    const name = GLib.DateTime.new_local(y, m, d, 12, 0, 0).format('%A');
    return name.charAt(0).toLocaleUpperCase() + name.slice(1);
}
