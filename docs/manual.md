# Kalahari: manual

This project brings the tab bar of Safari to Firefox, in the three layouts Compact, Separate and Vertical. In the Compact layout, which is the default, tabs, address bar and buttons share a single row, and the active tab itself serves as the address bar. The dimensions, colors and movements of this layout originate from Safari 27.2 and 27.3.1, in light mode as well as in dark mode. They were either measured or derived from the public source code of WebKit, the engine of Safari. Separate and Vertical follow measurements of Safari 27.3.1 and are described in the section "Tab layouts".

Two packages are available, since the editions of Firefox differ considerably in the kind of extension that they permit. In the following sections, "ESR version" and "add-on" denote the same package, which also supports Firefox Developer Edition, whereas "normal version" denotes the stylesheet. Liquid Glass depends on macOS and is currently limited to Firefox ESR 153 on this system. The translucent home page is additionally available on Linux, provided that the desktop environment supports transparent windows. The page behind the bar is visible on every system with the style `glass`, whereas the flat style always displays an opaque bar.

| | Normal version | ESR version |
|---|---|---|
| Intended for | every regular Firefox, from version 162 onwards | Firefox ESR 153, and Firefox Developer Edition from version 162 onwards |
| Form | a stylesheet and a small number of settings | an add-on in a single file |
| Layouts of Safari | Compact, Separate and Vertical, selected by a setting | Compact, Separate and Vertical, selected in the menu "View > Tab Layout" |
| Color of the bar | provided by a theme, for example by Adaptive Tab Bar Colour | taken from the page directly |
| Page visible behind the bar | no | yes, including videos in motion |
| Home page | in the color of Firefox | translucent material on macOS and Linux |
| Material of the buttons | imitated glass | Liquid Glass of macOS |
| Address of the active tab | address without `https://www.`, with emphasis on the domain | domain only, as in Safari |
| Closing several tabs in a row | widths change at once | movement of Safari |
| Scrolling with the keyboard | Firefox's own curves | curves of Safari |
| Swiping to the previous or next page | arrow of Firefox | the page follows the fingers, as in Safari |
| Buttons in the address field | buttons of Firefox | page menu, sound button and reload button of Safari |
| Tab groups | presentation of Firefox | one group at a time, as in Safari |
| Switching between tabs | widths change at once | after a click, icons and titles glide to their new places, whereas the keyboard switches at once |
| Dragging a tab along the bar | Firefox's own dragging, with the tolerances of Safari | movement of Safari |
| Dragging a tab out of the bar | opens a new window | thumbnail of the page, from which the new window grows |

The current version is a public beta. Its contents and the topics of the next versions are described in the [release notes](release-notes.md).

On macOS, the bar consists of glass. All other systems receive a flat style with the same layouts, whose fills are lighter or darker shades of the bar. The section "Glass and flat" describes how the style is selected.

Neither version modifies the application itself. The signature of Firefox therefore remains valid, and Firefox continues to update as usual.

## Installation of the normal version

1. Open `about:support` in Firefox and select "Show in Finder" next to "Profile Folder".
2. Quit Firefox.
3. Create a folder named `chrome` inside the profile folder, unless such a folder already exists, and copy `stylesheet/userChrome.css` together with the folder `stylesheet/icons` into this folder.
4. Copy `stylesheet/user.js` into the profile folder. If the profile already contains a file with this name, the lines are appended to the existing file instead.
5. Start Firefox.

## Installation of the ESR version

1. Download Firefox ESR from the website of Mozilla. The application is also named "Firefox"; for this reason, it should first be copied to the desktop, renamed to "Firefox ESR", and only then be moved to the Applications folder, where it can coexist with the regular edition.
2. Start Firefox ESR, open `about:support` and select "Show in Finder" next to "Profile Folder". Firefox ESR creates a profile of its own, and the profile of the regular edition remains untouched.
3. Quit Firefox ESR and copy `addon/user.js` into this profile folder. The file permits add-ons that do not carry a signature by Mozilla, a permission that the regular edition does not offer.
4. Start Firefox ESR again, open `about:addons`, select "Install Add-on From File" in the menu of the gear symbol, and choose `addon/kalahari.xpi`.
5. Restart Firefox ESR once.

The installation in Firefox Developer Edition consists of the same steps. This edition is a separate application with a profile of its own as well, and therefore leaves the regular Firefox and its data untouched.

Both editions can run at the same time. Nevertheless, macOS identifies them by the same name (`org.mozilla.firefox`), and a link from another application may therefore open in either edition.

## Transfer of existing data to Firefox ESR

Bookmarks, passwords and history can be transferred through Firefox Sync. Alternatively, the complete profile of the regular edition can be copied, including open tabs, extensions and the data of websites. Firefox ESR 153, however, is not able to read all data of a more recent edition. For this reason, the copy has to be converted by the enclosed tool, which leaves the original profile unchanged.

1. Start Firefox ESR once, which creates its own profile folder, and quit both editions of Firefox.
2. Replace the contents of this new folder with a copy of the original profile folder.
3. Execute `python3 addon/prepare-profile.py <original profile folder> <profile folder of Firefox ESR>` in the Terminal.
4. Append the lines of `addon/user.js` to the file `user.js` in the profile folder of Firefox ESR.
5. Start Firefox ESR in the Terminal with the option `--allow-downgrade`, which is only required for the first start, and install the add-on as described above.

After the transfer, both profiles are independent of each other. Firefox Sync requires a new login in Firefox ESR, and websites request the permission for notifications again.

## Tab layouts

Both versions offer the three layouts of Safari:

- **Compact** is the default. The active tab contains the address, and the entire bar occupies a single row.
- **Separate** displays the address in the middle of the first row, whereas the tabs share the width of a second row equally. The second row is omitted as long as the window contains only a single tab. If the space becomes scarce, the active tab retains a width of 197 points, and the remaining tabs shrink until only their icons are visible.
- **Vertical** displays the tabs in a column at the side of the window. This layout is based on the vertical tabs of Firefox. The column retains its own color on every page, and the address is centered above the page instead of the window. A narrow column consists of icons only, whereas a wide column additionally displays the titles and extends to the upper edge of the window.

The width of the column is changed by dragging its edge. In the ESR version, the column changes between its narrow and its wide form as soon as the pointer passes the middle between both, and the sidebar button opens the bookmarks, or the sidebar that was displayed most recently, without any effect on the width of the column. The bookmarks slide in at the outer edge of the window and move the column and the page aside, as in Safari. In the normal version, the sidebar button changes the width of the column. The additional tools that Firefox offers at the lower end of the column are hidden, because Safari does not provide an equivalent at this place. They remain available in the menu "View > Sidebar".

In the ESR version, the layout is selected in the menu "View > Tab Layout", in the same manner as in Safari. In the normal version, Separate is activated in `about:config` by creating the setting `kalahari.layout` as a string with the value `separate`. Vertical is activated by the settings `sidebar.revamp` and `sidebar.verticalTabs`, both with the value `true`. A change of the layout does not require a restart. As soon as the ESR version leaves the Vertical layout, the sidebar of Firefox returns to its previous state.

All layouts share the same capsules and buttons, and their dimensions were measured in Safari 27.3.1. In the ESR version, the bar of Separate and Vertical assumes exactly the color of the page, whereas the bar of the Compact layout is slightly lighter, which corresponds to the behavior of Safari in each case.

## Glass and flat

The setting `kalahari.style` in `about:config` is a string and selects the material of the bar in both packages:

- `glass` corresponds to Safari. With Firefox ESR 153 on macOS, the add-on employs the Liquid Glass of the system; in all other cases, Firefox draws an imitation.
- `flat` replaces the glass with plain fills, without edges, shadows and transparency. With the add-on, the bar assumes exactly the color of the page. With the stylesheet, the color originates from the theme, for example from Adaptive Tab Bar Colour.

As long as the setting is empty, macOS displays glass, and all other systems the flat style. With the stylesheet, the setting has to be created beforehand or activated in `user.js`.

## Transparency in the ESR version

The bar displays a blurred picture of the content that has been scrolled out of view above the page. This behavior belongs to the style `glass`, which has to be selected through `kalahari.style` outside of macOS. In Firefox Developer Edition and on other systems, the picture lies on a strip behind the bar, which is moved by the compositor of Firefox, the same component that also moves the page. During a movement with the mouse wheel, the strip follows the identical curve from the identical starting time, and page and picture consequently remain together. In Firefox ESR 153 on macOS, Core Animation, the graphics system of macOS, displays the layers of the page a second time behind the bar instead. The page and its picture therefore move in the same frame, regardless of the scrolling speed. Parts of a page that have never been visible, for example after a jump to the middle of a long page, are supplemented by a small picture. The lower ends of the parts that have been scrolled away remain in memory, which requires 96 MB at most for each window and allows the bar to display them immediately on the way back up. If a layer of the page cannot be displayed in this manner, the add-on draws the picture by itself. The same method is applied to animated elements of a page, and it is limited to the exact area of the animation. The setting `kalahari.native.layers` in `about:config` switches this mechanism off when it receives the value `false`.

If a website keeps a header of its own at the upper edge, as on apple.com, Safari treats this header differently in the two appearances of macOS, and the ESR version adopts this behavior. In light mode, the bar assumes the color of the header, and the content of the page is no longer visible behind the bar. In dark mode, the same applies only to dark headers, whereas a light header is ignored and the bar remains transparent. Furthermore, Safari searches for such a header only until the first click or the first scrolling on a page. A header that appears at a later time has no effect, and the bar becomes transparent as soon as the original header has been closed, for example a banner. Users who prefer a transparent bar in every case can create the setting `kalahari.glass.always` in `about:config` with the value `true`, which takes effect within approximately one second.

On the home page and in every new tab, the entire window consists of the translucent material that Safari employs for its start page, through which the desktop remains faintly visible. The material turns opaque as soon as another window becomes active. On macOS, the system additionally blurs the desktop behind the window. On Linux, Firefox provides transparency without any blur, whereas several desktop environments offer an extension for this purpose, for example an effect of KWin that blurs the area behind selected windows. The material appears together with the style `glass`, while the flat style retains an opaque home page. If a wallpaper has been selected for the home page, the wallpaper takes precedence over the material.

## Width of the tabs

In the Compact layout of both versions, a tab never exceeds 24.2 % of the width of the window. One or two tabs are therefore displayed in the middle of the window, in the same manner as in Safari. The active tab receives at least 90 % of this maximum, although not more than a third of the available space, and the remaining tabs share the rest equally. A tab that is too narrow for a title displays its icon only.

In the ESR version, the remaining tabs preserve their width after a click on a close button, with the result that the next close button arrives directly below the pointer. They expand as soon as the pointer leaves the bar. After Command-W, they expand immediately.

## Private windows

A private window displays the word "Private" at the left side of the bar, inside of the sidebar button if this button is present in the toolbar. The address field of a private window is always dark. In the layouts Separate and Vertical, this field consists of dark glass, through which the color of the bar remains visible. In the ESR version, the remaining parts of the window additionally follow the appearance of macOS, whereas Firefox by default displays every private window in dark colors. This behavior can be switched off by means of the setting `kalahari.private.safari` in `about:config`.

## Scrolling in the ESR version

The ESR version adopts the scrolling behavior of Safari by default. Movements on a trackpad take effect without any enlargement, and the arrow keys, the space bar and Page Down follow the curves of WebKit. For this purpose, the add-on adjusts the scrolling settings of Firefox. The previous values are stored beforehand and return as soon as the setting `kalahari.scroll.safari` receives the value `false`, or as soon as the add-on is switched off or removed. The option for smooth scrolling in the settings of Firefox is not affected and remains under the control of the user.

## Swiping between pages in the ESR version

A swipe with two fingers moves the page itself. On the way back, the current page slides to the right and uncovers the previous page, whereas on the way forward the next page arrives from the right. The movement is executed by Core Animation as well and continues smoothly even while Firefox is occupied with the next page. The previous page is represented by a picture, which the add-on takes at the moment in which the user leaves the page. These pictures remain in memory exclusively, are never written to the disk, and disappear together with the tab. If no picture is available, for example after a restart of Firefox, an empty page is displayed until the real page has been loaded.

The swipe requires the setting "Swipe between pages" in the trackpad settings of macOS. The arrow of Firefox returns as soon as the setting `kalahari.swipe.safari` in `about:config` receives the value `false`, or as soon as "Reduce motion" is active in macOS.

## Default buttons in the ESR version

A toolbar that has never been customized receives the arrangement of a new Safari window. For this purpose, the button of the sidebar appears at the left end, and a share button is placed directly after the tabs, whereas Firefox View and the account button leave the toolbar. Both removed buttons remain available under "Customize Toolbar…", and the account can additionally be reached through the application menu. The share button opens the panel of macOS for the present page and is inactive on pages that have no shareable address, for example the home page.

As soon as the toolbar contains a change by the user, this arrangement is not applied, and any later modification is preserved. Buttons of extensions are not regarded as such a change. If the flag `kalahari.toolbar.safari` is switched off, or if the add-on is removed, the buttons of Firefox return to their original positions.

## Extensions beside the tabs

Firefox places the button of an extension at the right end of the toolbar. In both versions, the button can be moved to the left side of the tabs as follows:

1. Open the menu with the puzzle symbol, select the gear symbol next to the extension, and choose "Pin to Toolbar".
2. Right-click an empty area of the toolbar and choose "Customize Toolbar…".
3. Drag the button to the left side of the address bar and select "Done".

Extensions that are located directly next to each other share one glass capsule, in the same manner as in Safari.

## Menus

Menus and panels consist of the translucent material of macOS. The suggestions below the address follow the measurements of Safari 27.2 regarding width, corners and blur, and those of Safari 27.3.1 regarding the colors in dark mode. As such, the page remains clearly visible behind the panel, and the selected entry appears in the accent color of the system.

## Bookmarks toolbar

By default, Firefox displays the bookmarks toolbar only on the home page. In both versions, these bookmarks are presented as a part of the page instead of an additional bar, and the row is omitted entirely as long as the toolbar does not contain any bookmarks.

## Address

In both versions, the address in the active tab is shortened. As soon as the address bar is selected, either by a click or by Command-L, the complete address appears, and copying always yields the complete address.

Firefox can preserve the search terms in the address field while the results of a search are displayed. This option is part of the settings for the search in Firefox, and it determines the appearance of the field in this case. As in Safari, the active tab then contains a magnifier and the search terms, irrespective of the search engine, together with the regular buttons of a page. In the Compact layout of the ESR version, the entry "Show Address" of the page menu displays the address of the results.

With the flag `kalahari.search.engine`, the field of the ESR version additionally presents the icon and the name of the search engine. All search engines receive the same presentation, including the default engine. A click on the name opens a menu with the installed search engines, and the selected engine repeats the present search. The cross next to the name displays the address of the page.

## Buttons in the address field

In the Compact layout of the ESR version, the active tab ends with the same buttons as in Safari. The button of the page menu is visible on every website. The sound button appears next to this position as soon as the page plays a sound; it is blue during playback and gray while the tab is muted. The reload button is displayed below the pointer and while a page loads. All of these buttons remain available while the address is being edited.

The page menu contains the functions that Firefox and the installed extensions offer for the present page, for example the reader view, the picture-in-picture mode or a translation. In this regard, the menu respects the settings of Firefox: an entry appears exactly when Firefox would display the corresponding button, and it disappears as soon as the function is disabled in Firefox or in the extension. The menu furthermore provides the bookmark, the zoom level, the search on the page and the website settings, which open the security panel of Firefox. The flag `kalahari.menu.safari` replaces the menu with the individual buttons of Firefox.

In the normal version and in the other two layouts, the buttons of Firefox and of extensions retain their own place in the field. In the Compact layout, they are located between the address and the reload button, which remains permanently visible in this case. If the active tab is very narrow, the address takes precedence, and only as many buttons are displayed as the remaining space permits.

## Tab groups

In the Compact and Separate layouts of the ESR version, tab groups follow the concept of Safari: the bar displays the tabs of a single group, and a button at the left end of the toolbar, next to the button of the sidebar, changes between the groups. Without a group, this button consists of a neutral symbol; otherwise, it contains the name that was chosen for the group. The corresponding menu creates, renames and deletes groups. A new tab belongs to the group that is currently displayed, and pinned tabs are visible in every group. If the last tab of a group is closed, the group remains available with an empty tab.

The groups are those of Firefox itself. Consequently, they are saved and restored by Firefox as usual, and existing groups appear in the menu without any preparation. The tabs of the remaining groups are hidden and continue to exist. The flag `kalahari.groups.safari` restores the presentation of Firefox, in which all groups share the bar, and the hidden tabs become visible again. The same applies when the add-on is switched off. Private windows do not contain this button, as in Safari, and present possible groups in the manner of Firefox.

## Behavior during a drag

In the Compact layout, a neighboring tab moves aside as soon as the dragged tab has reached its far end, whereas in the normal version this movement begins slightly earlier. In the Separate layout of the ESR version, the neighboring tab already moves when the dragged tab has reached its middle, which corresponds to the behavior of Safari. For the same behavior in the normal version, the setting `browser.tabs.dragDrop.moveOverThresholdPercent` should receive the value `50`. The pointer may leave the row by approximately 100 points without interrupting the movement. The only exception is the space below the row of the Separate layout, where the tab leaves the row and turns into a thumbnail of its page as soon as the pointer has passed the lower edge. A tab that arrives at the start of the bar occupies the first place, whereas a tab that is pulled beyond this point is pinned. Dropping a tab on top of another tab does not create a tab group by default; groups remain available through the context menu and, in the ESR version, through the button described in the section "Tab groups".

## Behavior of Safari as an option

At several points, the ESR version deliberately replaces a behavior of Firefox with the corresponding behavior of Safari. Each of these points can be reversed with a flag of its own. For this purpose, `about:config` is opened in the address field, and a search for `kalahari` displays all flags. Every change takes effect immediately, and the settings that were active beforehand return.

| Flag | Default | Effect of the opposite value |
|---|---|---|
| `kalahari.scroll.safari` | `true` | Firefox scrolls with its own settings. |
| `kalahari.swipe.safari` | `true` | A swipe between pages displays the arrow of Firefox. |
| `kalahari.drag.safari` | `true` | Firefox drags the tabs, and dropping a tab on top of another tab creates a tab group. |
| `kalahari.menu.safari` | `true` | The address field contains the individual buttons of Firefox and of extensions instead of the page menu. |
| `kalahari.groups.safari` | `true` | All tab groups share the bar, with the labels and colors of Firefox. |
| `kalahari.private.safari` | `true` | Private windows are always dark. |
| `kalahari.toolbar.safari` | `true` | A toolbar without customization contains the default buttons of Firefox. |
| `kalahari.search.engine` | `false` | The address field displays the name of the search engine in front of the search terms, with a menu of all search engines. |
| `kalahari.star.always` | `false` | The bookmark star is visible on every page. |
| `kalahari.glass.always` | `false` | The bar remains transparent on websites with a header of their own. |

In the normal version, only `kalahari.style`, `kalahari.layout` and `kalahari.star.always` are available. The latter has to be created as a boolean value or activated in `user.js`. The behavior during a drag is determined by the settings in `user.js`.

Before version 0.1.7, the file `user.js` of the ESR version contained three lines that begin with `browser.tabs.dragDrop.`. After an update from one of these versions, the three lines should be deleted, since Firefox would otherwise restore their values at every start.

## Adjustments

The first section of `userChrome.css`, or of `source/style.css`, contains all dimensions and colors as variables with explanations. Among others, the minimum width of the active tab, the height of the row and the size of the text can be changed at this place. The width of the address field and the height of the second row in the Separate layout are part of the same section.

## Privacy

Neither version establishes a connection to the internet or collects data. The ESR version reads the colors and small pictures of the current page in order to display them behind the bar. These pictures remain in memory exclusively and are never written to the disk. As the add-on requires extensive permissions within Firefox, the file `kalahari.xpi` contains its complete source code in readable form, which can be inspected with any program for ZIP archives.

The file `addon/user.js` permits add-ons without a signature by Mozilla in the profile in which it is installed. For this reason, further add-ons in this profile should only be obtained from trusted sources, for example from addons.mozilla.org.

## Updates of Firefox

The normal version relies exclusively on the stylesheet mechanism of Firefox and consequently requires only occasional adjustments when Mozilla redesigns the toolbar. This version was tested on macOS with Firefox 162 and with the beta of Firefox 163. The add-on is adapted to ESR 153, whose toolbar remains unchanged throughout its period of support, and to the editions from version 162 onwards. In the Developer Edition, a new version of Firefox can require an update of the add-on, since the toolbar of this edition is still under development.

## Removal

For the normal version, `userChrome.css` and the added lines of `user.js` are deleted from the profile folder. For the ESR version, the add-on is removed in `about:addons`, followed by a restart of Firefox ESR. In both cases, Firefox preserves the settings that originate from `user.js`, and each of these settings can be reset in `about:config`. The same applies to every setting with the prefix `kalahari.` that was changed by the user, although these settings no longer have any effect.

## Reports

Observations during the beta are welcome. The [release notes](release-notes.md) describe which details a report should contain.
