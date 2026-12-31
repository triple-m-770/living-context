"""Build a portable setup ZIP from an explicit list. Requires only the Python standard library."""
from pathlib import Path
import sys
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED

root = Path(__file__).resolve().parent.parent
app = ["install.cjs", "sync.cjs", "setup/server.cjs", "setup/index.html", "setup/app.css", "setup/app.js"]
app.extend(f"personal/{name}.cjs" for name in ("setup", "reader", "summary", "local", "career", "journal"))
launchers = ["Start Windows.cmd", "Start Mac.command", "Start Linux.sh"]
entries = {f"app/{f}": root / f for f in app}
entries.update({f: root / "setup" / f for f in launchers})
entries.update({f: root / f for f in ["START HERE.txt", "LICENSE"]})

if __name__ == "__main__":
    out = Path(sys.argv[1] if len(sys.argv) > 1 else "Living-Context-Setup.zip")
    with ZipFile(out, "x") as archive:
        for name, source in entries.items():
            data = source.read_bytes().replace(b"\r\n", b"\n")
            if name.endswith(".cmd"):
                data = data.replace(b"\n", b"\r\n")
            entry = ZipInfo("Living Context Setup/" + name)
            entry.create_system = 3
            entry.external_attr = (0o100755 if name in launchers else 0o100644) << 16
            archive.writestr(entry, data, compress_type=ZIP_DEFLATED)
    with ZipFile(out) as archive:
        if archive.testzip():
            raise ValueError("Setup archive integrity check failed")
        print(out.name, len(archive.infolist()), "files")
