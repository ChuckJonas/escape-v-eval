"""Build the direct-play HTML edition and the editable static project archive."""
import base64
import re
import subprocess
import tempfile
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
RELEASE = ROOT / "release"


def data_url(path, media_type):
    encoded = base64.b64encode(path.read_bytes()).decode("ascii")
    return f"data:{media_type};base64,{encoded}"


def standalone():
    script = subprocess.run(
        ["esbuild", "js/main.js", "--bundle", "--format=iife", "--target=es2020", "--charset=utf8"],
        cwd=ROOT, check=True, capture_output=True, encoding="utf-8",
    ).stdout
    template = (ROOT / "index.html").read_text(encoding="utf-8")
    styles = (ROOT / "style.css").read_text(encoding="utf-8")
    for font in (ROOT / "assets").glob("*.woff2"):
        styles = styles.replace("./assets/" + font.name, data_url(font, "font/woff2"))
    template = re.sub(r'\s*<link\s+rel="preload"[^>]*>', "", template)
    template = template.replace("./assets/mark.svg", data_url(ROOT / "assets/mark.svg", "image/svg+xml"))
    template = re.sub(r'<link\s+rel="stylesheet"\s+href="./style\.css"\s*/?>',
                      lambda _: "<style>\n" + styles + "\n</style>", template)
    licences = "\n\n".join(path.read_text(encoding="utf-8") for path in sorted((ROOT / "assets").glob("*-LICENSE.txt")))
    embedded = '<script type="text/plain" id="font-licences">\n' + licences + "\n</script>\n"
    embedded += "<script>\n" + script.replace("</script", "<\\/script") + "\n</script>"
    return template.replace('<script type="module" src="./js/main.js"></script>', embedded)


def main():
    RELEASE.mkdir(exist_ok=True)
    files = [ROOT / name for name in ("index.html", "style.css", "DESIGN.md", "tools/package.py")]
    for pattern in ("assets/*", "js/*.js", "tests/*.mjs"):
        files.extend(sorted(path for path in ROOT.glob(pattern) if path.is_file()))
    with tempfile.TemporaryDirectory(dir=RELEASE) as temp:
        stage = Path(temp)
        player = stage / "Escape-V.html"
        player.write_text(standalone(), encoding="utf-8")
        archive = stage / "Escape-V.zip"
        with zipfile.ZipFile(archive, "w", zipfile.ZIP_DEFLATED) as package:
            for path in files:
                package.write(path, path.relative_to(ROOT))
        for artifact in (player, archive):
            artifact.replace(RELEASE / artifact.name)


if __name__ == "__main__":
    main()
