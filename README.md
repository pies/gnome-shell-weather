# Weather for GNOME Shell

A GNOME Shell extension (GNOME 48–50) that shows the current temperature in the top bar. Its menu has
the current weather and a forecast of up to 14 days: day and night temperature, and wind.

- Weather from [Open-Meteo](https://open-meteo.com/): free, no API key, no account.
- One location, found by name in the settings (Open-Meteo's place search). The default is Sopot.
- Settings open from the menu's settings button or with `gnome-extensions prefs weather@ninozaur.com`.

## Install

```sh
git clone https://github.com/pies/gnome-shell-weather
cd gnome-shell-weather
glib-compile-schemas schemas
ln -s "$PWD" ~/.local/share/gnome-shell/extensions/weather@ninozaur.com
```

Log out and back in, then: `gnome-extensions enable weather@ninozaur.com`.

## License

MIT, see [LICENSE](LICENSE).
