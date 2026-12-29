"""Schreibt die AltStore-Quelle passend zur gebauten App.

Aufruf: python3 scripts/altstore-source.py App.app app.ipa <repo> <tag> <commit> ziel.json
Version, Bundle-ID und Berechtigungen kommen aus der Info.plist, weil AltStore sie abgleicht.
"""
import datetime
import json
import os
import plistlib
import sys

app, ipa, repo, tag, commit, target = sys.argv[1:]
with open(os.path.join(app, "Info.plist"), "rb") as f:
    info = plistlib.load(f)

icon = (f"https://raw.githubusercontent.com/{repo}/{commit}"
        "/ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512%402x.png")
source = {
    "name": "i4 Monitor",
    "subtitle": "OBD-Daten deines BMW i4",
    "website": f"https://github.com/{repo}",
    "iconURL": icon,
    "tintColor": "#1558b8",
    "apps": [{
        "name": info["CFBundleDisplayName"],
        "bundleIdentifier": info["CFBundleIdentifier"],
        "developerName": repo.split("/")[0],
        "subtitle": "Akku, Leistung und Diagnose per OBD-Dongle",
        "localizedDescription": (
            "Liest Daten eines BMW i4 über einen Bluetooth-Dongle (Vgate iCar Pro BLE 4.0). "
            "Die App liest nur und verändert nichts am Auto.\n\n"
            "Testversion. Kein Produkt von BMW. Fahrzeugdaten: OBDb, CC BY-SA 4.0."
        ),
        "iconURL": icon,
        "tintColor": "#1558b8",
        "category": "utilities",
        "versions": [{
            "version": info["CFBundleShortVersionString"],
            "buildVersion": info["CFBundleVersion"],
            "date": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
            "localizedDescription": f"Automatischer Build aus {commit[:7]}",
            "downloadURL": f"https://github.com/{repo}/releases/download/{tag}/{os.path.basename(ipa)}",
            "size": os.path.getsize(ipa),
            "minOSVersion": info["MinimumOSVersion"],
        }],
        "appPermissions": {
            "entitlements": [],
            "privacy": {k: v for k, v in info.items() if k.startswith("NS") and k.endswith("UsageDescription")},
        },
    }],
    "news": [],
}
with open(target, "w") as f:
    json.dump(source, f, ensure_ascii=False, indent=2)
