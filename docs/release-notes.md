# Kalahari: first public beta

Version 0.1.10 is the first version of this project that is intended for a wider audience. The beta comprises two packages with a common source: an add-on for Firefox ESR 153 and Firefox Developer Edition, which contains the complete range of functions, and a stylesheet for every regular Firefox from version 162 onwards.

## Contents of the beta

- The three tab layouts of Safari: Compact, Separate and Vertical, in light mode and in dark mode.
- Two materials for the bar: glass on macOS, and a flat style on Linux and Windows. Either of these can be selected on every system.
- With the style `glass`, a bar through which the page remains visible while it is scrolled. On macOS with Firefox ESR 153, the picture behind the bar is moved by Core Animation in the same frame as the page itself.
- On macOS, Liquid Glass for the buttons. On macOS and Linux, the translucent start page.
- The movements of Safari for opening, closing, dragging and switching tabs, and a page that follows the fingers during a swipe to the previous or next page.
- Tab groups, page menu, sound button, share button and the arrangement of the toolbar according to Safari.
- Individual settings for all of these behaviors, which are listed in [flags.md](flags.md).

## Changes in version 0.1.10

- **Name.** The project was previously called "Compact Tabs" and has received its final name. The add-on replaces the former version by itself and adopts all settings, after which a restart of Firefox is required.
- **One add-on for two editions.** The same file supports Firefox ESR 153 and Firefox Developer Edition from version 162 onwards, on all systems. Tab groups, page menu, dragging, closing, toolbar and layouts are therefore available outside of macOS for the first time.
- **Tab groups.** If all tabs of the displayed group are closed at the same time, or if the group is deleted in the panel of Firefox, the window changes to the tabs without a group. In earlier versions, the window was closed in this situation.
- **Flat style.** The flag `kalahari.style` selects between glass and flat. The flat style assumes exactly the color of the page and does not require any additional extension for this purpose.
- **Firefox 163.** The add-on considers the modules that Mozilla has moved in this version. If a module of the operating system cannot be loaded, only the native effects are omitted, while all other functions remain available.
- **Buttons in front of the tabs.** All buttons that are placed next to each other share one capsule, in the same manner as the buttons behind the tabs. The sidebar button, the button for the tab groups, and the pair of back and forward retain capsules of their own.
- **Outlines.** The fine line around each button is visible on both sides at every display scale. Below a scale of 200 %, individual sides were omitted previously, depending on the position of the button.
- **Page behind the bar on Linux and in the Developer Edition.** The compositor of Firefox moves the picture behind the bar together with the page. With a mouse wheel, the distance between the two typically amounts to 1 to 3 milliseconds, whereas entire frames separated them in earlier versions.
- **Home page on Linux.** With the style `glass`, the desktop is visible through the home page and through every new tab, in the same manner as on macOS.
- **Inactive windows.** The outlines of the buttons consist of a single line of constant strength as long as another window is active.
- **Suggestions.** The list below the address retains its position when the pointer enters or leaves the panel, and the typed words no longer move when the close button appears.
- **Equal appearance in all versions.** Firefox ESR 153, Firefox 162 and Firefox 163 present the same sizes, distances and icons. The stylesheet contains the icons of Safari as well, which were reserved for the add-on in earlier versions.
- **Separate and Vertical.** The label "Not Secure" is located in front of the address and no longer covers its beginning, and the VPN button of Firefox receives the width that its symbol requires. After a change from Vertical to another layout, the sidebar returns to its previous state.

## Improvements since version 0.1.9

- **Page behind the bar.** The header that many websites keep at the upper edge was mistaken for a part of the page at regular intervals of 256 points, which displaced the content behind the bar for a single frame. Such headers are now recognized permanently.
- **Undrawn parts.** Firefox draws only those parts of a page layer that contain visible content, and hides the remainder, which may still show an earlier picture. The bar now respects the same boundary, whereas black areas or fragments of other parts of the page were visible previously.
- **Elements in front of the page.** A single element that lies in front of the page, for example a highlighted paragraph, remains visible behind the bar until the element has passed the entire height of the bar.
- **Scrolling back up.** The lower ends of the parts that have been scrolled away remain in memory. The content behind the bar is therefore sharp from the beginning, whereas a coarse picture previously served as a substitute until Firefox had drawn the page again.
- **Reload button.** The button appears only while the pointer rests on the active tab, even during a load. Arrow and cross are exchanged at once and at the same place. The animation of Firefox, which appeared at a lower position and only on some occasions, and the short dimming after each load no longer occur.

## Requirements

| | Add-on | Stylesheet |
|---|---|---|
| Firefox | ESR 153, or Developer Edition 162 or later | 162 or later |
| System | macOS, Linux, Windows | macOS, Linux, Windows |
| Liquid Glass | macOS 26 or later with Firefox ESR 153 | imitated |

The measurements were carried out on macOS 27.3.1 with the built-in display and trackpad of a MacBook, and the tests on macOS and Linux. Reports from other configurations are particularly valuable during the beta, for example from external displays with a different scale, from a mouse with a wheel, from earlier versions of macOS, and from Windows.

## Topics for the next versions

- Liquid Glass in the Developer Edition on macOS.
- Pinned tabs that belong to an individual tab group, as in Safari.
- The address of the page in the share panel.
- The exact color of the bar above very dark pages.
- The header of the bookmarks in the sidebar.

## Reports

A report should contain the version of Firefox, the operating system and its version, the tab layout, and the address of a public page on which the behavior can be observed. If the add-on is concerned, the messages with the word "Kalahari" in the browser console (Command-Shift-J, or Control-Shift-J outside of macOS) are helpful in addition. Screenshots of private pages are not required.
