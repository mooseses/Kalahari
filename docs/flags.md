# Flags

All flags are settings in `about:config` with the prefix `kalahari.`. Unless stated otherwise, a change takes effect within approximately one second. Since version 0.1.6, all available flags of the type yes/no and the flag `style` are listed in `about:config` with their default values, and a search for `kalahari` displays the complete list.

State: **0.1.1**, **0.1.2**, **0.1.3**, **0.1.4**, **0.1.5**, **0.1.6**, **0.1.7**, **0.1.8**, **0.1.9** and **0.1.10** = available since this version; **1.0** = planned with the new structure.

## General

| Flag | Type | Default | Effect | State |
|---|---|---|---|---|
| `enabled` | yes/no | `true` | Switches off all changes at once and restores the regular appearance of Firefox. | 1.0 |
| `layout` | text | `compact` | Tab layout: `separate`, `compact` or `vertical`. The menu "View > Tab Layout" changes the same flag. With `vertical`, the add-on additionally switches the vertical tabs of Firefox on (`sidebar.verticalTabs`), and both settings follow each other. | 0.1.5 |
| `toolbar.safari` | yes/no | `true` | A toolbar that has never been customized receives the buttons for the sidebar and for sharing, while Firefox View and the account button are removed from the toolbar. Changes by the user always take precedence. If this flag is switched off, the default buttons of Firefox return. | 0.1.9 |
| `style` | text | empty | Material of the bar: `glass` as in Safari, or `flat` with plain fills in shades of the bar and without any transparency. As long as the value is empty, macOS receives glass and every other system the flat style. On macOS, a change from `flat` to `glass` applies completely to the next window. This flag is also available in the stylesheet. | 0.1.10 |
| `icons` | yes/no | `true` | The buttons for the sidebar, back, forward, new tab and all tabs carry icons in the shapes and sizes of Safari. If this flag is switched off, the icons of Firefox appear. In the stylesheet, `user.js` switches this flag on together with `svg.context-properties.content.enabled`, which permits the icons to adopt the color of the bar. | 0.1.10 |
| `density` | text | `safari` | `safari` uses the measured heights, `touch` enlarges all targets to at least 44 points. | 1.0 |

## Glass and colors

| Flag | Type | Default | Effect | State |
|---|---|---|---|---|
| `glass.enabled` | yes/no | `true` | Shows the page behind the bar. If this flag is switched off, the bar has a plain color. | 1.0 |
| `glass.always` | yes/no | `false` | The bar also remains transparent on websites whose own header would make the bar of Safari opaque. | 0.1.1 |
| `glass.buttons` | yes/no | `true` | Buttons made of the Liquid Glass of macOS. Otherwise, the glass is drawn by Firefox. | 1.0 |
| `glass.live` | text | `auto` | Frequency of new pictures while something moves behind the bar: `auto` adapts to the processor time, `high` aims at every frame, `low` limits the rate to 10 per second and saves energy. | 1.0 |
| `glass.follow` | yes/no | `true` | The bar follows the wheel and the fingers directly instead of waiting for the page. The behavior itself has been active since version 0.1.2. | 1.0 |
| `colors.source` | text | `auto` | `page` takes the colors from the page, `theme` from the theme of Firefox. `auto` prefers a theme if one is active, for example Adaptive Tab Bar Colour. | 1.0 |
| `home.glass` | yes/no | `true` | Home page and new tabs consist of a translucent material, on macOS and on Linux. | 1.0 |

## Tabs

| Flag | Type | Default | Effect | State |
|---|---|---|---|---|
| `tabs.minWidth` | number | `44` | Smallest width of a tab in points, below which the strip scrolls. | 1.0 |
| `tabs.activeWidth` | number | `0` | Width of the active tab in points. `0` uses the rule of Safari. | 1.0 |
| `tabs.closeOnHover` | yes/no | `true` | The close button only appears under the pointer. | 1.0 |
| `tabs.keepWidth` | yes/no | `true` | After a click on a close button, the widths remain unchanged until the pointer leaves the bar, as in Safari. The behavior itself has been active since version 0.1.2. | 1.0 |
| `drag.safari` | yes/no | `true` | Tabs are dragged as in Safari: a neighboring tab moves aside at the same point, a tab that is pulled beyond the start of the strip is pinned at once, and dropping a tab on top of another one does not create a tab group. If this flag is switched off, Firefox executes every drag with its own settings, including the creation of groups. | 0.1.6 |
| `groups.safari` | yes/no | `true` | The bar displays the tabs of a single group, and a button at the left end of the toolbar changes between the groups. If this flag is switched off, Firefox presents all groups in the bar, and all hidden tabs become visible again. | 0.1.7 |

## Movement

| Flag | Type | Default | Effect | State |
|---|---|---|---|---|
| `motion.enabled` | text | `auto` | `auto` respects the setting "Reduce motion" of macOS; `on` and `off` override this setting. | 1.0 |
| `motion.thumbnail` | yes/no | `true` | A tab that is pulled out of the bar becomes a thumbnail of the page. | 1.0 |
| `motion.newWindow` | yes/no | `true` | A new window grows out of the thumbnail. | 1.0 |
| `scroll.safari` | yes/no | `true` | Scrolling with the wheel and the keyboard follows the curves of Safari. The option for smooth scrolling in the settings of Firefox is not affected. The previous settings of the user are stored and restored when this flag is switched off. | 0.1.2 |
| `swipe.safari` | yes/no | `true` | During a swipe to the previous or next page, the page follows the fingers. Otherwise, the arrow of Firefox appears. | 0.1.3 |

## Address and badges

| Flag | Type | Default | Effect | State |
|---|---|---|---|---|
| `address.domainOnly` | yes/no | `true` | The active tab displays the domain only. The complete address appears during editing. | 1.0 |
| `menu.safari` | yes/no | `true` | The active tab ends with the page menu of Safari, which contains the functions of Firefox and of extensions for the present page. If this flag is switched off, the individual buttons appear in the field. | 0.1.7 |
| `search.engine` | yes/no | `false` | On the page with the results of a search, the field displays the icon and the name of the search engine in front of the search terms. A click on the name opens a menu, which repeats the search with a different engine, and the cross displays the address of the page. By default, the field contains a magnifier and the search terms, as in Safari. | 0.1.8 |
| `star.always` | yes/no | `false` | The bookmark star is visible on every page, as in Firefox. Otherwise, it only appears on pages with a bookmark. This flag is also available in the stylesheet. | 0.1.6 |
| `private.safari` | yes/no | `true` | Private windows follow the light or dark appearance of macOS instead of always being dark. The previous setting of the user is stored and restored when this flag is switched off. | 0.1.2 |
| `badge.private` | text | `left` | Position of the badge in private windows: `left` as in Safari, `right` as in Firefox, or `hidden`. The position on the left has been active since version 0.1.2. | 1.0 |
| `bookmarks.homeOnly` | yes/no | `true` | Bookmarks appear as a part of the home page instead of an additional bar. | 1.0 |

## Diagnosis

| Flag | Type | Default | Effect | State |
|---|---|---|---|---|
| `native.enabled` | yes/no | `true` | Permits the use of functions of macOS. The switch is intended for the search for errors. A restart is required. | 1.0 |
| `native.layers` | yes/no | `true` | Core Animation displays the page behind the bar and moves the pages during a swipe. Otherwise, the add-on draws both by itself. | 0.1.4 |
| `debug.log` | yes/no | `false` | Writes measurements and decisions to the console of the browser, without addresses or titles. | 1.0 |
| `debug.overlay` | yes/no | `false` | Displays the refresh rate, the delay and the processor time of the glass inside of the bar. | 1.0 |

`layout.previous` is an internal mark. It exists as long as the vertical tabs of Firefox are switched on by the add-on, and contains the previous state of the sidebar, which returns together with another layout or with the removal of the add-on.

`macos.trying` is a further internal mark and should not be changed by hand. Its presence after a start indicates that Firefox was terminated while the native parts were being loaded, and the native parts remain switched off as a precaution.

`layers.trying` fulfils the same purpose for the layers of a page. It exists during the first minute after their first use, and a termination of Firefox within this minute leaves the mark behind. In this case, the add-on draws the bar and the swipe by itself from the next start on, whereas the glass of the buttons remains active. The layers become available again with the next version of Firefox, or from the following start on if the mark is removed in `about:config`.
