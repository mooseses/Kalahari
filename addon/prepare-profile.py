#!/usr/bin/env python3
"""Prepares the COPY of a Firefox profile for Firefox ESR 153.

    python3 prepare-profile.py <original profile> <copy>

Firefox 162 stores some data of websites and add-ons in a format that ESR 153 cannot read.
This tool converts these data in the copy. It also removes everything that would connect
the two profiles with each other. The original is never changed. Firefox has to be closed
while its profile is copied. The copy has to be at its final place, and not in use.
"""

import fcntl
import json
import os
import re
import shutil
import sqlite3
import struct
import sys
from glob import glob
from urllib.parse import quote

# Versions of the databases in which websites and add-ons keep their data (IndexedDB).
NEW_VERSION, ESR_VERSION = 27 << 4, 26 << 4

CONTAINERS_VERSION = 6
USUAL_CONTAINERS = {1: "personal", 2: "work", 3: "banking", 4: "shopping"}

# Prefs with an identity that both editions must not share: for Firefox Sync, for
# notifications, and for the group to which a profile belongs.
IDENTITY = r'user_pref\("(services\.sync\.|identity\.fxaccounts\.|dom\.push\.userAgentID|toolkit\.profiles\.|browser\.profiles\.)'

# Every stored value begins with this tag. Since version 9 of the format, the number next to
# it also contains the version, which is the only difference between both formats.
HEADER, NEW_FORMAT = 0xFFF10000, 9


# ---- Compressed values (Snappy) ----------------------------------------------


def parts(block):
    """Takes compressed data apart: the part itself, its bytes, and how far back it refers.
    A part without a distance contains its bytes directly."""
    position = 0
    while block[position] >= 0x80:
        position += 1
    position += 1
    yield block[:position], b"", None
    data = bytearray()
    while position < len(block):
        start, tag = position, block[position]
        kind, size, distance = tag & 3, (tag >> 2) + 1, None
        position += 1
        if kind == 0:
            if size > 60:
                extra = size - 60
                size = int.from_bytes(block[position : position + extra], "little") + 1
                position += extra
            piece = block[position : position + size]
            position += size
        else:
            if kind == 1:
                size, distance = (tag >> 2 & 7) + 4, (tag >> 5) << 8 | block[position]
                position += 1
            else:
                width = 2 if kind == 2 else 4
                distance = int.from_bytes(block[position : position + width], "little")
                position += width
            if not 0 < distance <= len(data):
                raise ValueError("damaged value")
            piece = bytes(data[-distance:][:size])
            while len(piece) < size:
                piece += piece[: size - len(piece)]
        if len(piece) != size:
            raise ValueError("damaged value")
        data += piece
        yield block[start:position], piece, distance


def decompress(block):
    return b"".join([piece for _, piece, _ in parts(block)])


def plain(piece):
    """A part that contains its bytes directly."""
    size = len(piece) - 1
    if size < 60:
        return bytes([size << 2]) + piece
    return b"\xfc" + struct.pack("<I", size) + piece


# ---- Values -------------------------------------------------------------------


def convert_start(data):
    """Returns the first eight bytes of a value as ESR expects them, or None if they fit."""
    number, tag = struct.unpack("<II", data[:8])
    version = number >> 16
    if tag != HEADER or version == 0:
        return None
    if version != NEW_FORMAT:
        raise ValueError(f"unknown format {version}")
    return struct.pack("<II", number & 0xFFFF, tag)


def convert_block(block):
    """The same for a compressed value. Returns None if nothing has to be changed."""
    walk = parts(block)
    result = [next(walk)[0]]
    first, piece, _ = next(walk)
    if len(piece) < 8:
        # Zeros in an old value can end the first part early. Such a value stays as it is.
        if convert_start(decompress(block)) is None:
            return None
        raise ValueError("unexpected start")
    head = convert_start(piece)
    if head is None:
        return None
    result.append(first[: -len(piece)] + head + piece[8:])
    original, position = [piece], len(piece)
    for part, piece, distance in walk:
        # Parts that refer to the changed bytes get their old content directly.
        if distance and position - distance < 8:
            part = plain(piece)
        result.append(part)
        original.append(piece)
        position += len(piece)
    result = b"".join(result)
    if decompress(result) != head + b"".join(original)[8:]:
        raise ValueError("conversion failed")
    return result


CRC_TABLE = []
for number in range(256):
    for _ in range(8):
        number = number >> 1 ^ (0x82F63B78 if number & 1 else 0)
    CRC_TABLE.append(number)


def checksum(data):
    """Like the one of the Snappy format, except that Firefox omits the last inversion."""
    crc = 0xFFFFFFFF
    for byte in data:
        crc = CRC_TABLE[(crc ^ byte) & 0xFF] ^ crc >> 8
    return ((crc >> 15 | crc << 17) + 0xA282EAD8) & 0xFFFFFFFF


def convert_file(path):
    """Large values are files of their own, which consist of several blocks."""
    with open(path, "rb") as file:
        content = file.read()
    position = 0
    while position + 4 <= len(content):
        kind = content[position]
        end = position + 4 + int.from_bytes(content[position + 1 : position + 4], "little")
        if kind in (0, 1):
            block = content[position + 8 : end]
            data = decompress(block) if kind == 0 else block
            if struct.pack("<I", checksum(data)) != content[position + 4 : position + 8]:
                raise ValueError("wrong checksum")
            head = convert_start(data)
            if head is None:
                return False
            data = head + data[8:]
            block = convert_block(block) if kind == 0 else data
            chunk = bytes([kind]) + len(block + b"crc_").to_bytes(3, "little") + struct.pack("<I", checksum(data)) + block
            with open(path, "wb") as file:
                file.write(content[:position] + chunk + content[end:])
            return True
        position = end
    return False


def convert_database(path, count):
    with sqlite3.connect(path) as database:
        version = database.execute("PRAGMA user_version").fetchone()[0]
        if version <= ESR_VERSION:
            return False
        if version != NEW_VERSION:
            raise ValueError(f"unknown database version {version >> 4}")

        def convert(value):
            changed = convert_block(value)
            count["values"] += changed is not None
            return value if changed is None else changed

        database.create_function("convert", 1, convert)
        database.execute("UPDATE object_data SET data = convert(data) WHERE typeof(data) = 'blob'")
        files = path[: -len(".sqlite")] + ".files"
        for (ids,) in database.execute("SELECT file_ids FROM object_data WHERE file_ids IS NOT NULL"):
            for number in re.findall(r"(?:^|\s)\.(\d+)", ids):
                count["large values"] += convert_file(os.path.join(files, number))
        database.execute(f"PRAGMA user_version = {ESR_VERSION}")
    database.execute("PRAGMA wal_checkpoint(TRUNCATE)")
    database.close()
    return True


# ---- The profile --------------------------------------------------------------


def remove(path):
    if os.path.isdir(path) and not os.path.islink(path):
        shutil.rmtree(path)
    elif os.path.lexists(path):
        os.remove(path)
    else:
        return 0
    return 1


def convert_containers(path):
    """ESR replaces a newer list of containers with the four usual ones, unless it is adapted."""
    with open(path, encoding="utf-8") as file:
        data = json.load(file)
    if data["version"] <= CONTAINERS_VERSION:
        return
    for container in data["identities"]:
        number = container["userContextId"]
        if not container.get("name") and not container.get("l10nId"):
            if number in USUAL_CONTAINERS:
                container["l10nId"] = "user-context-" + USUAL_CONTAINERS[number]
            else:
                container["name"] = f"Container {number}"
    names = ("lastUserContextId", "identities")
    with open(path, "w", encoding="utf-8") as file:
        json.dump({"version": CONTAINERS_VERSION, **{name: data[name] for name in names}}, file)


def is_open(profile):
    lock = os.path.join(profile, ".parentlock")
    if not os.path.exists(lock):
        return False
    with open(lock, "r+") as file:
        try:
            fcntl.lockf(file, fcntl.LOCK_EX | fcntl.LOCK_NB)
            return False
        except OSError:
            return True


def main(original, copy):
    original, copy = os.path.realpath(original), os.path.realpath(copy)
    inside = lambda *names: os.path.join(copy, *names)
    for profile in (original, copy):
        if not os.path.exists(os.path.join(profile, "prefs.js")):
            sys.exit(f"This is not a Firefox profile: {profile}")
    if original == copy:
        sys.exit("The original has to stay as it is. Please give the folder of the copy.")
    if is_open(copy):
        sys.exit(f"Firefox is still open with this profile: {copy}")

    # The data of websites and add-ons.
    count = {"databases": 0, "values": 0, "large values": 0}
    failed = 0
    for path in sorted(glob(inside("storage", "*", "*", "idb", "*.sqlite"))):
        try:
            count["databases"] += convert_database(path, count)
        except (ValueError, OSError, sqlite3.Error) as error:
            failed += 1
            print(f"  not converted: {os.path.relpath(path, copy)} ({error})")
    print("Converted:", ", ".join(f"{number} {name}" for name, number in count.items()), f"({failed} failed)")

    # Websites download these files again.
    caches = sum(remove(path) for path in glob(inside("storage", "*", "*", "cache")))
    remove(inside("serviceworker.txt"))
    print(f"Removed: downloaded files of {caches} websites")

    # A list of all websites with data. ESR creates its own.
    if os.path.exists(inside("storage.sqlite")):
        with sqlite3.connect(inside("storage.sqlite")) as database:
            for table in ("origin", "repository", "cache"):
                database.execute(f"DROP TABLE IF EXISTS {table}")
            database.execute("UPDATE database SET cache_version = 0")
            database.execute(f"PRAGMA user_version = {(2 << 16) + 3}")
        database.close()

    if os.path.exists(inside("containers.json")):
        convert_containers(inside("containers.json"))

    # Paths that lead to the original.
    for name in ("extensions.json", "pkcs11.txt", "prefs.js"):
        if os.path.exists(inside(name)):
            with open(inside(name), encoding="utf-8", newline="") as file:
                text = file.read()
            for old, new in ((original, copy), (quote(original), quote(copy))):
                text = re.sub(re.escape(old) + r"(?![\w.-])", lambda _: new, text)
            if name == "prefs.js":
                text = re.sub(rf"(?m)^{IDENTITY}.*\n", "", text)
            with open(inside(name), "w", encoding="utf-8", newline="") as file:
                file.write(text)
    for name in ("addonStartup.json.lz4", "startupCache", ".parentlock", "lock", "weave"):
        remove(inside(name))
    signed_in = remove(inside("signedInUser.json"))
    for path in glob(inside("storage", "permanent", "chrome", "idb", "2918063365piupsah.*")):
        remove(path)
    print("Firefox Sync:", "please sign in again in Firefox ESR" if signed_in else "was not in use")
    return failed


if __name__ == "__main__":
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    sys.exit(1 if main(*sys.argv[1:]) else 0)
