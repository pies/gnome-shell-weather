// SPDX-License-Identifier: MIT
// Weather for one location from Open-Meteo: current conditions in the top
// bar, and a few days of forecast in the menu.

import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import St from 'gi://St';
import Clutter from 'gi://Clutter';

import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

import {_, useLanguage} from './i18n.js';
import {newSession, fetchForecast, describe, formatTemperature, describeWind, dayName, weekday} from './weather.js';

const POLL_SECONDS = 15 * 60;
const RETRY_SECONDS = 2 * 60;
const STALE_MS = 2 * 60 * 60 * 1000; // show "Updated at" only when data is older
const SETTINGS_DELAY_MS = 300; // choosing a place changes four keys: fetch once

// Lighter text, as opacity (0–255) so it suits both light and dark menus.
const DIM = {
    'ninozaur-weather-place': 180,
    'ninozaur-weather-summary': 205,
    'ninozaur-weather-heading': 140,
    'ninozaur-weather-dim': 155,
};

function label(text, styleClass, props = {}) {
    const opacity = Math.min(255, ...styleClass.split(' ').map(c => DIM[c] ?? 255));
    return new St.Label({text, style_class: styleClass, y_align: Clutter.ActorAlign.CENTER, opacity, ...props});
}

// The top-bar button and its menu. A plain panel button rather than a subclass: a GObject class can
// be registered only once per shell session, which would stop the extension loading a second time.
class Indicator {
    constructor(extension) {
        this.button = new PanelMenu.Button(0.0, 'Clever Weather');
        this.menu = this.button.menu;
        const box = new St.BoxLayout({style_class: 'panel-status-menu-box'});
        this._icon = new St.Icon({icon_name: 'weather-overcast-symbolic', style_class: 'system-status-icon ninozaur-weather-panel-icon'});
        this._temp = label('…', 'ninozaur-weather-panel-label');
        box.add_child(this._icon);
        box.add_child(this._temp);
        this.button.add_child(box);

        // Header: big icon, place, condition and temperature.
        // Header and forecast are plain widgets, not menu items: a menu item
        // that cannot be activated is drawn greyed out as disabled.
        const headerBox = new St.BoxLayout({style_class: 'ninozaur-weather-header', x_expand: true});
        this._bigIcon = new St.Icon({icon_name: 'weather-overcast-symbolic', icon_size: 48});
        const text = new St.BoxLayout({orientation: Clutter.Orientation.VERTICAL, y_align: Clutter.ActorAlign.CENTER});
        this._place = label('', 'ninozaur-weather-place');
        this._now = label(_('Loading…'), 'ninozaur-weather-now');
        text.add_child(this._place);
        text.add_child(this._now);
        headerBox.add_child(this._bigIcon);
        headerBox.add_child(text);
        headerBox.add_child(new St.Widget({x_expand: true}));
        const settingsButton = new St.Button({
            style_class: 'button ninozaur-weather-settings',
            child: new St.Icon({icon_name: 'emblem-system-symbolic', icon_size: 16}),
            accessible_name: _('Weather settings'),
            can_focus: true,
            y_align: Clutter.ActorAlign.START,
        });
        settingsButton.connect('clicked', () => {
            this.menu.close();
            extension.openPreferences();
        });
        headerBox.add_child(settingsButton);
        this.menu.box.add_child(headerBox);

        // Forecast: one row per day.
        this._days = new St.BoxLayout({orientation: Clutter.Orientation.VERTICAL, style_class: 'ninozaur-weather-days', x_expand: true});
        this.menu.box.add_child(this._days);

        // Status line: hidden while the data is fresh.
        this._status = label('', 'ninozaur-weather-status', {visible: false});
        this.menu.box.add_child(this._status);
        this._fetchedAt = null;
        this._error = null;
        this.menu.connectObject('open-state-changed', (_menu, open) => {
            if (open)
                this._syncStatus();
        }, this.button);
    }

    _syncStatus() {
        let text = '';
        if (!this._fetchedAt) {
            text = this._error ?? '';
        } else if (Date.now() - this._fetchedAt > STALE_MS) {
            const t = GLib.DateTime.new_from_unix_local(Math.round(this._fetchedAt / 1000));
            const today = GLib.DateTime.new_now_local();
            const sameDay = t.get_year() === today.get_year() && t.get_day_of_year() === today.get_day_of_year();
            const time = t.format('%H:%M');
            text = _('Updated at %s').replace('%s', sameDay ? time : `${weekday(t)} ${time}`);
        }
        this._status.text = text;
        this._status.visible = Boolean(text);
    }

    setPlace(name) {
        this._place.text = name;
    }

    showForecast(forecast, fetchedAt, imperial) {
        const now = describe(forecast.current.code, forecast.current.isDay);
        const temp = formatTemperature(forecast.current.temperature);
        this._icon.icon_name = now.icon;
        this._bigIcon.icon_name = now.icon;
        this._temp.text = temp;
        this._now.text = `${now.text}, ${temp}`;

        this._days.destroy_all_children();
        this._days.add_child(this._row(
            label('', 'ninozaur-weather-day'),
            new St.Widget({style_class: 'ninozaur-weather-icon-slot'}),
            label(_('Day'), 'ninozaur-weather-temp ninozaur-weather-heading'),
            label(_('Night'), 'ninozaur-weather-temp ninozaur-weather-heading'),
            label(_('Wind'), 'ninozaur-weather-summary ninozaur-weather-heading')));
        forecast.days.forEach((day, i) => {
            const d = describe(day.code);
            const icon = new St.Icon({icon_name: d.icon, icon_size: 24, style_class: 'ninozaur-weather-icon-slot'});
            const row = this._row(
                label(dayName(forecast.days, i), 'ninozaur-weather-day'),
                icon,
                label(formatTemperature(day.max), 'ninozaur-weather-temp ninozaur-weather-max'),
                label(formatTemperature(day.min), 'ninozaur-weather-temp ninozaur-weather-dim'),
                label(describeWind(day.wind, imperial), 'ninozaur-weather-summary'));
            row.accessible_name = `${dayName(forecast.days, i)}: ${d.text}`;
            this._days.add_child(row);
        });

        this._fetchedAt = fetchedAt;
        this._error = null;
        this._syncStatus();
    }

    _row(...children) {
        const row = new St.BoxLayout({style_class: 'ninozaur-weather-row', x_expand: true});
        for (const c of children)
            row.add_child(c);
        return row;
    }

    showError(message, stale) {
        this._error = message;
        this._syncStatus();
        if (!stale) {
            this._temp.text = '⚠';
            this._now.text = _('No weather data');
        }
    }

    destroy() {
        this._icon.destroy();
        this._icon = null;
        this._temp.destroy();
        this._temp = null;
        this._bigIcon.destroy();
        this._bigIcon = null;
        this._place.destroy();
        this._place = null;
        this._now.destroy();
        this._now = null;
        this._days.destroy();
        this._days = null;
        this._status.destroy();
        this._status = null;
        // Last: it destroys whatever else is inside it, its menu's too.
        this.button.destroy();
        this.button = null;
        this.menu = null;
    }
}

export default class WeatherExtension extends Extension {
    enable() {
        this._settings = this.getSettings();
        this._session = newSession();
        this._indicator = new Indicator(this);
        this._hasData = false;
        Main.panel.addToStatusArea(this.uuid, this._indicator.button);
        // A language chosen in the settings: its translations load, then the menu is built again.
        if (this._settings.get_string('language'))
            this._useLanguage();
        this._settingsId = this._settings.connect('changed', (_s, key) => {
            if (key === 'language') {
                this._useLanguage();
                return;
            }
            if (this._settingsTimer)
                GLib.source_remove(this._settingsTimer);
            this._settingsTimer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, SETTINGS_DELAY_MS, () => {
                this._settingsTimer = 0;
                this._hasData = false;
                this.poll();
                return GLib.SOURCE_REMOVE;
            });
        });
        // After a failed fetch, try again as soon as the network comes back.
        this._network = Gio.NetworkMonitor.get_default();
        this._networkId = this._network.connect('network-changed', (_m, available) => {
            if (available && this._failed)
                this.poll();
        });
        this.poll();
    }

    disable() {
        this._settings.disconnect(this._settingsId);
        this._settings = null;
        if (this._settingsTimer)
            GLib.source_remove(this._settingsTimer);
        this._settingsTimer = 0;
        this._network.disconnect(this._networkId);
        this._network = null;
        this._pollCancellable?.cancel();
        this._pollCancellable = null;
        if (this._timer)
            GLib.source_remove(this._timer);
        this._timer = null;
        this._session.abort();
        this._session = null;
        this._indicator.destroy();
        this._indicator = null;
    }

    async _useLanguage() {
        await useLanguage(this.path, this._settings.get_string('language'));
        // Disabled meanwhile.
        if (!this._indicator)
            return;
        this._indicator.destroy();
        this._indicator = new Indicator(this);
        Main.panel.addToStatusArea(this.uuid, this._indicator.button);
        this._hasData = false;
        this.poll();
    }

    _schedule(seconds) {
        if (this._timer)
            GLib.source_remove(this._timer);
        this._timer = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, seconds, () => {
            this._timer = null;
            this.poll();
            return GLib.SOURCE_REMOVE;
        });
    }

    async poll() {
        // A newer poll (e.g. after a location change) replaces a running one.
        this._pollCancellable?.cancel();
        const cancellable = this._pollCancellable = new Gio.Cancellable();
        const s = this._settings;
        this._indicator.setPlace(s.get_string('location-name'));
        const imperial = s.get_string('units') === 'imperial';
        let next = POLL_SECONDS;
        try {
            const forecast = await fetchForecast(this._session,
                s.get_double('latitude'), s.get_double('longitude'), s.get_int('days'), imperial, cancellable);
            this._indicator?.showForecast(forecast, Date.now(), imperial);
            this._hasData = true;
            this._failed = false;
        } catch (e) {
            if (cancellable.is_cancelled())
                return;
            this._indicator?.showError(_('Cannot get weather: %s').replace('%s', e.message ?? e), this._hasData);
            this._failed = true;
            next = RETRY_SECONDS;
        }
        if (this._indicator)
            this._schedule(next);
    }
}
