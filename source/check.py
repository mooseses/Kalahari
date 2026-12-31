#!/usr/bin/env python3
"""Checks the add-on in a running Firefox and takes a picture of every layout.

    export MOZ_REMOTE_ALLOW_SYSTEM_ACCESS=1
    firefox --no-remote --profile <test profile> --marionette -remote-allow-system-access
    python3 check.py <folder for the pictures>

Since version 163, Firefox expects the variable instead of the last option.
The check opens and closes tabs and changes the layout. It is intended for a profile that is
used for tests only. Firefox stays open afterwards.
"""

import base64
import json
import socket
import sys
import time
from pathlib import Path

PORT = 2828
PARTS = "glass domain pill motion strip panel page swipe menu column groups".split()

ADDON = """
const done = arguments[arguments.length - 1];
const { AddonManager } = ChromeUtils.importESModule("resource://gre/modules/AddonManager.sys.mjs");
AddonManager.getAddonByID("kalahari@local").then(addon => done(addon && [addon.version, addon.isActive]));
"""

# The windows, all tabs, the tabs in the bar, and the name of the group in the bar.
STATE = """
return [
  [...Services.wm.getEnumerator("navigator:browser")].length,
  gBrowser.tabs.filter(tab => !tab.closing).length,
  gBrowser.visibleTabs.length,
  gBrowser.selectedTab.group?.label ?? null,
];
"""

OPEN = """
const page = number => `data:text/html,<title>Page ${number}</title><body style="background: %23e7d3b8">`;
window.testTabs = [1, 2, 3, 4].map(number => gBrowser.addTrustedTab(page(number)));
gBrowser.selectedTab = window.testTabs[0];
"""

GROUP = """
const [, , , tab] = window.testTabs;
gBrowser.addTabGroup([tab], { label: "Work" });
gBrowser.selectedTab = tab;
"""

LAYOUT = """
const { height } = document.getElementById("navigator-toolbox").getBoundingClientRect();
return [Math.round(height), !!gBrowser.tabContainer.verticalMode];
"""

MESSAGES = r"""
return Services.console.getMessageArray().map(entry => String(entry.message ?? entry))
  .filter(text => /chrome:\/\/kalahari|Kalahari:/.test(text)).map(text => text.slice(0, 300)).slice(0, 8);
"""


class Firefox:
    """The remote control of Firefox (Marionette): messages in JSON, each with its length."""

    def __init__(self):
        for _ in range(60):
            try:
                self.socket = socket.create_connection(("127.0.0.1", PORT), 5)
                break
            except OSError:
                time.sleep(0.5)
        else:
            sys.exit(f"No Firefox with --marionette on port {PORT}")
        self.socket.settimeout(30)
        self.number = 0
        self.receive()
        self.send("WebDriver:NewSession", capabilities={})
        self.send("Marionette:SetContext", value="chrome")

    def receive(self):
        size = b""
        while not size.endswith(b":"):
            size += self.socket.recv(1)
        size, data = int(size[:-1]), b""
        while len(data) < size:
            data += self.socket.recv(size - len(data))
        return json.loads(data)

    def send(self, name, **values):
        self.number += 1
        message = json.dumps([0, self.number, name, values]).encode()
        self.socket.sendall(b"%d:%s" % (len(message), message))
        _, _, error, result = self.receive()
        if error:
            raise RuntimeError(error["message"])
        return result

    def run(self, script, *values, wait=0, kind="ExecuteScript"):
        result = self.send(f"WebDriver:{kind}", script=script, args=values, sandbox="system")["value"]
        time.sleep(wait)
        return result

    def picture(self, path):
        data = self.send("WebDriver:TakeScreenshot", full=False, hash=False)["value"]
        path.write_bytes(base64.b64decode(data))


def main():
    folder = Path(sys.argv[1])
    folder.mkdir(parents=True, exist_ok=True)
    firefox = Firefox()
    failed = []

    def check(name, is_right, found):
        print("ok    " if is_right else "FAILED", name, "" if is_right else found, flush=True)
        is_right or failed.append(name)

    time.sleep(2)
    print("Firefox", firefox.run("return `${Services.appinfo.version} ${Services.appinfo.OS}`;"))
    addon = firefox.run(ADDON, kind="ExecuteAsyncScript")
    check("the add-on is active", addon and addon[1], addon)
    if not firefox.run("return !!window.Kalahari;"):
        print(firefox.run(MESSAGES))
        sys.exit("The add-on does not run.")

    names = firefox.run("return document.documentElement.getAttributeNames();")
    check("all parts run", all(f"ct-{part}" in names for part in PARTS), names)
    # Firefox shows a robot in the address field while it is controlled.
    firefox.run('document.getElementById("remote-control-box")?.remove();')

    firefox.run(OPEN, wait=1.5)
    firefox.run(GROUP, wait=1)
    state = firefox.run(STATE)
    check("a group shows its own tabs only", state[2:] == [1, "Work"], state)
    firefox.run("gBrowser.removeTab(gBrowser.selectedTab);", wait=1)
    state = firefox.run(STATE)
    check("without its last tab, the group and the window remain", state[0] == 1 and state[3] == "Work", state)
    firefox.run("gBrowser.removeTabGroup(gBrowser.selectedTab.group);", wait=1)
    state = firefox.run(STATE)
    check("without the group, all other tabs remain", state[0] == 1 and state[1] == 4 and state[3] is None, state)

    for layout, is_vertical in (("separate", False), ("vertical", True), ("compact", False)):
        firefox.run('Services.prefs.setStringPref("kalahari.layout", arguments[0]);', layout, wait=1.5)
        firefox.picture(folder / f"{layout}.png")
        found = firefox.run(LAYOUT)
        check(f"layout {layout}", found[1] == is_vertical and (found[0] > 60) == (layout == "separate"), found)

    firefox.run('Services.prefs.clearUserPref("kalahari.layout"); gBrowser.removeTabs([...gBrowser.tabs].slice(1));', wait=0.5)
    messages = firefox.run(MESSAGES)
    check("no messages in the console", not messages, messages)
    firefox.send("WebDriver:DeleteSession")
    print("failed:", ", ".join(failed) if failed else "nothing")
    sys.exit(bool(failed))


main()
