# Kalahari: Safari-style tabs for Firefox

Kalahari brings the tab bar of Safari to Firefox, in the three layouts Compact, Separate and Vertical. In the Compact layout, tabs, address bar and buttons share a single row, and the active tab itself serves as the address bar. On macOS, the bar consists of Liquid Glass, whereas Linux and Windows receive a flat style with the same layouts and the same behavior.

![The Compact layout of Kalahari in Firefox with four tabs, in the glass style above and in the flat style below](docs/images/compact.png)

*The Compact layout on Linux, with the glass style above and the flat style below.*

The current version is a public beta, whose contents are described in the [release notes](docs/release-notes.md).

## Which package is suitable?

| | Add-on | Stylesheet |
|---|---|---|
| Intended for | Firefox ESR 153 and Firefox Developer Edition, from version 162 onwards | every regular Firefox, from version 162 onwards |
| Form | an add-on in a single file | `userChrome.css` and a small number of settings |
| Tab groups, page menu, dragging and closing tabs | as in Safari | as in Firefox |
| Color of the bar | taken from the page | provided by a theme, for example by [Adaptive Tab Bar Colour](https://github.com/atbc-org/Adaptive-Tab-Bar-Colour) |
| Page visible behind the bar | with the style `glass`, on every system | not available |
| Liquid Glass | on macOS with Firefox ESR 153, imitated elsewhere | imitated |

The add-on offers the complete range of functions. The regular edition of Firefox only accepts add-ons with a signature by Mozilla, which is not available for extensions of this kind, and therefore relies on the stylesheet.

## Installation of the add-on

1. Install Firefox ESR 153 or Firefox Developer Edition and quit the application.
2. Copy `addon/user.js` into the profile folder, which is displayed in `about:support`.
3. Start Firefox, open `about:addons`, and select "Install Add-on From File" in the menu of the gear symbol.
4. Choose `addon/kalahari.xpi` and restart Firefox once.

The file `user.js` permits add-ons without a signature by Mozilla in this profile. For this reason, further add-ons should only be obtained from trusted sources.

## Installation of the stylesheet

1. Open the profile folder through `about:support` and quit Firefox.
2. Copy `stylesheet/userChrome.css` and the folder `stylesheet/icons` into a folder named `chrome` inside the profile folder.
3. Copy `stylesheet/user.js` into the profile folder, or append its lines to an existing file with this name.
4. Start Firefox.

## Layouts and styles

The add-on offers the layouts in the menu "View > Tab Layout", in the same manner as Safari. The setting `kalahari.style` in `about:config` selects the material of the bar and accepts the values `glass` and `flat`. Without a choice, macOS displays glass, and every other system the flat style.

Every behavior that follows Safari instead of Firefox can be deactivated individually, and all settings are listed in [flags.md](docs/flags.md). The [manual](docs/manual.md) describes the layouts, tab groups, private windows, extensions beside the tabs, the transfer of an existing profile, and the removal of both packages.

## Privacy

Neither package establishes a connection to the internet or collects data. The application itself remains unmodified, and Firefox continues to receive its updates from Mozilla.

## Building from source

The folder `source` contains the stylesheets, the script and the icons. Both packages are created together by `sh source/build.sh`, and `sh source/release.sh` additionally packs the archives of a release. The script `source/check.py` examines the add-on in a running Firefox with a test profile.

## Contributions and reports

Observations during the beta are welcome, and the [release notes](docs/release-notes.md) describe which details a report should contain.

## License

The project is available under the terms of the [MIT License](LICENSE). The appearance of the capsules is inspired by [Neptune](https://github.com/yiiyahui/Neptune-Firefox) (MIT License, (c) 2024 AYAYA). Firefox is a trademark of the Mozilla Foundation, and Safari, macOS and Liquid Glass are trademarks of Apple Inc. The project is independent of both organizations.
