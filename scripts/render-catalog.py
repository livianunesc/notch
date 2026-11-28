"""Render verified booklets for use without Poppler at runtime."""

import argparse
import json
from pathlib import Path

import fitz
from PIL import Image


def render(catalog, records):
    for record in records:
        with fitz.open(catalog / record["booklet"]) as document:
            if len(document) != record["pageCount"]:
                raise ValueError(f"Contagem de páginas divergente em {record['id']}")
            pages = {row["page"] for row in record["questions"]}
            pages.update(row["support"] for row in record["questions"] if row.get("support"))
            pages.update(
                part["page"]
                for row in record["questions"]
                for section in ("continuation", "context", "supportSections")
                for part in row.get(section, [])
            )
            if record.get("essayPage"):
                pages.add(record["essayPage"])

            target = catalog / "pages" / record["id"]
            target.mkdir(parents=True, exist_ok=True)
            for number in sorted(pages):
                page = document[number - 1]
                output = target / f"{number}.webp"
                zoom = 1600 / max(page.rect.width, page.rect.height)
                pixmap = page.get_pixmap(matrix=fitz.Matrix(zoom, zoom), alpha=False)
                image = Image.frombytes("RGB", (pixmap.width, pixmap.height), pixmap.samples)
                temporary = output.with_suffix(".tmp")
                image.save(temporary, format="WEBP", quality=80, method=4)
                temporary.replace(output)
            for output in target.glob("*.webp"):
                if output.stem.isdecimal() and int(output.stem) not in pages:
                    output.unlink()
            print(f"{record['id']}: {len(pages)} páginas", flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--manifest", type=Path, help="Manifesto alternativo para preparar um subconjunto.")
    args = parser.parse_args()
    catalog = Path(__file__).resolve().parents[1] / "catalog"
    records = json.loads((args.manifest or catalog / "manifest.json").read_text(encoding="utf-8"))
    render(catalog, records)
