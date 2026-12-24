from pathlib import Path
import sys


SCRIPT_TAG = '<script src="mobile-job-links.js"></script>'


def ensure_mobile_job_links(path):
    if not Path("mobile-job-links.js").is_file():
        raise SystemExit("mobile-job-links.js is missing")

    html = path.read_text(encoding="utf-8")
    if SCRIPT_TAG in html:
        return
    if "</body>" not in html:
        raise SystemExit(f"{path} does not contain a closing body tag")

    path.write_text(
        html.replace("</body>", f"  {SCRIPT_TAG}\n</body>", 1),
        encoding="utf-8",
    )


if len(sys.argv) < 2:
    raise SystemExit("Provide at least one HTML file to update")

for filename in sys.argv[1:]:
    ensure_mobile_job_links(Path(filename))
