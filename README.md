# Clever Weather for GNOME Shell

A GNOME Shell extension (GNOME 50) that shows the current temperature in the top bar. Its menu has
the current weather and a forecast of up to 14 days: day and night temperature, and wind.

![The menu: today's weather and a five-day forecast](docs/menu.png)

![Settings: location, forecast days, units](docs/settings.png)

- Weather from [Open-Meteo](https://open-meteo.com/): free, no API key, no account. Weather data by
  [Open-Meteo.com](https://open-meteo.com/), under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
- °C and km/h, or °F and mph (in the settings).
- In English, Polish, Ukrainian, German, French, Spanish, Brazilian Portuguese, Italian, Simplified Chinese and Japanese, following the desktop's language, or the one chosen in the settings; place names too.
- One location, found by name in the settings (Open-Meteo's place search). The default is Sopot.
- Settings open from the menu's settings button or with `gnome-extensions prefs weather@ninozaur.com`.

## Install

```sh
git clone https://github.com/pies/gnome-shell-weather
cd gnome-shell-weather
glib-compile-schemas schemas
# The translations (needs gettext)
for po in po/*.po; do l=$(basename "$po" .po); mkdir -p locale/$l/LC_MESSAGES; msgfmt -o locale/$l/LC_MESSAGES/ninozaur-weather.mo "$po"; done
mkdir -p ~/.local/share/gnome-shell/extensions
ln -s "$PWD" ~/.local/share/gnome-shell/extensions/weather@ninozaur.com
```

Log out and back in, then: `gnome-extensions enable weather@ninozaur.com`.

## Translations

The texts are in `po/`. After changing the code, update the template and the translations:

```sh
xgettext --from-code=UTF-8 --language=JavaScript -k_ -kN_ --no-location -o po/ninozaur-weather.pot *.js
for po in po/*.po; do msgmerge -U --backup=none "$po" po/ninozaur-weather.pot; done
```

A new language is a new `po/<language>.po`; pull requests are welcome.

## Changes

See [CHANGELOG.md](CHANGELOG.md) for what is new in each version.

## License

MIT, see [LICENSE](LICENSE).
