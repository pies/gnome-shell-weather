// SPDX-License-Identifier: MIT
// Preferences: search for a place with Open-Meteo geocoding, pick one, and
// choose how many days of forecast to show.

import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk';

import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

import {_, newSession, searchPlaces} from './weather.js';

const SEARCH_DELAY_MS = 400;

export default class WeatherPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();
        const session = newSession();
        let cancellable = null;
        let timer = 0;

        const page = new Adw.PreferencesPage();
        window.add(page);

        // Current location and number of days.
        const current = new Adw.PreferencesGroup({title: _('Location')});
        const currentRow = new Adw.ActionRow();
        const showCurrent = () => {
            currentRow.title = settings.get_string('location-name');
            currentRow.subtitle = settings.get_string('location-detail');
        };
        showCurrent();
        current.add(currentRow);
        const daysRow = new Adw.SpinRow({
            title: _('Forecast days'),
            subtitle: _('Today included'),
            adjustment: new Gtk.Adjustment({lower: 1, upper: 14, step_increment: 1}),
        });
        settings.bind('days', daysRow, 'value', Gio.SettingsBindFlags.DEFAULT);
        current.add(daysRow);
        const unitsRow = new Adw.ComboRow({
            title: _('Units'),
            model: Gtk.StringList.new(['°C, km/h', '°F, mph']),
            selected: settings.get_string('units') === 'imperial' ? 1 : 0,
        });
        unitsRow.connect('notify::selected', () =>
            settings.set_string('units', unitsRow.selected === 1 ? 'imperial' : 'metric'));
        current.add(unitsRow);
        page.add(current);

        // Search.
        const search = new Adw.PreferencesGroup({title: _('Change location')});
        const entry = new Gtk.SearchEntry({placeholder_text: _('Search for a town or city'), hexpand: true});
        search.add(entry);
        const results = new Gtk.ListBox({selection_mode: Gtk.SelectionMode.NONE, css_classes: ['boxed-list']});
        results.set_margin_top(12);
        results.visible = false;
        search.add(results);
        const status = new Gtk.Label({css_classes: ['dim-label'], margin_top: 12, visible: false});
        search.add(status);
        page.add(search);

        const setStatus = text => {
            status.label = text;
            status.visible = Boolean(text);
        };

        const runSearch = async query => {
            cancellable?.cancel();
            cancellable = new Gio.Cancellable();
            const mine = cancellable;
            results.remove_all();
            results.visible = false;
            if (query.length < 2) {
                setStatus('');
                return;
            }
            setStatus(_('Searching…'));
            try {
                const places = await searchPlaces(session, query, mine);
                if (mine.is_cancelled())
                    return;
                setStatus(places.length ? '' : _('No places found'));
                for (const place of places) {
                    const row = new Adw.ActionRow({title: place.name, subtitle: place.detail, activatable: true});
                    row.connect('activated', () => {
                        settings.set_string('location-name', place.name);
                        settings.set_string('location-detail', place.detail);
                        settings.set_double('latitude', place.latitude);
                        settings.set_double('longitude', place.longitude);
                        showCurrent();
                        entry.text = '';
                    });
                    results.append(row);
                }
                results.visible = places.length > 0;
            } catch (e) {
                if (!mine.is_cancelled())
                    setStatus(_('Search failed: %s').replace('%s', e.message ?? e));
            }
        };

        entry.connect('search-changed', () => {
            if (timer)
                GLib.source_remove(timer);
            timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, SEARCH_DELAY_MS, () => {
                timer = 0;
                runSearch(entry.text.trim());
                return GLib.SOURCE_REMOVE;
            });
        });

        // Open-Meteo's terms ask for this credit.
        const credit = new Adw.PreferencesGroup();
        credit.add(new Gtk.Label({
            label: _('Weather data by %s (CC BY 4.0)').replace('%s', '<a href="https://open-meteo.com/">Open-Meteo.com</a>'),
            use_markup: true,
            css_classes: ['dim-label'],
        }));
        page.add(credit);

        window.connect('close-request', () => {
            if (timer)
                GLib.source_remove(timer);
            cancellable?.cancel();
            session.abort();
            return false;
        });
    }
}
