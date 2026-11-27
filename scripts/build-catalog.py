#!/usr/bin/env python3
"""Generate catalog rows from local regular ENEM blue booklets and answer keys."""

import argparse
import collections
import json
import re
import subprocess
from pathlib import Path

import fitz

ROOT = Path(__file__).resolve().parents[1] / "catalog"
HEADING = re.compile(r"^QUEST[ÃA]O\s*(\d{1,3})\b", re.I)
SECTION = re.compile(
    r"^(Questões de|LINGUAGENS, CÓDIGOS|CIÊNCIAS (HUMANAS|DA NATUREZA)|MATEMÁTICA E SUAS)",
    re.I,
)
SOURCE = "https://download.inep.gov.br/enem/provas_e_gabaritos/"


def answer_key(path, year, day):
    layout = subprocess.run(
        ["pdftotext", "-layout", str(path), "-"],
        check=True, capture_output=True, encoding="utf-8",
    ).stdout
    version = 1 if day == 1 else 7
    if not (f"Gabarito {year}" in layout and f"CADERNO {version}" in layout and "Azul" in layout):
        raise ValueError(f"Identificação inesperada no gabarito: {path}")

    entries = {}
    start = 1 if day == 1 else 91
    valid = set(start + i for i in range(45))
    for line in layout.splitlines():
        tokens = line.split()
        if not tokens or not tokens[0].isdecimal() or int(tokens[0]) not in valid:
            continue
        number = int(tokens[0])
        bilingual = day == 1 and number <= 5
        if len(tokens) != (5 if bilingual else 4) or int(tokens[-2]) != number + 45:
            raise ValueError(f"Linha de gabarito incompleta: {line}")
        keys = [f"{number}-en", f"{number}-es"] if bilingual else [str(number)]
        for key, letter in zip(keys + [str(number + 45)], tokens[1:-2] + tokens[-1:]):
            if key in entries or letter not in {"A", "B", "C", "D", "E", "Anulado"}:
                raise ValueError(f"Valor inválido no gabarito: {key} {letter}")
            entries[key] = "X" if letter == "Anulado" else letter
        valid.remove(number)
    if valid:
        raise ValueError(f"Linhas ausentes no gabarito: {sorted(valid)}")
    return entries


def page_lines(page):
    result = []
    blocks = page.get_text("dict", flags=fitz.TEXTFLAGS_DICT & ~fitz.TEXT_PRESERVE_IMAGES)["blocks"]
    for block in blocks:
        for line in block.get("lines", []):
            x, y, right, bottom = line["bbox"]
            text = "".join(span["text"] for span in line["spans"]).strip()
            if 60 <= y and bottom <= page.rect.height - 34 and line["dir"][0] > .8 and text:
                result.append((x, y, right, bottom, text))
    return result


def normalized_crop(page, left, top, right, bottom):
    width = right - left
    height = bottom - top
    return {
        "x": round(left / page.rect.width, 6),
        "y": round(top / page.rect.height, 6),
        "width": round(width / page.rect.width, 6),
        "height": round(height / page.rect.height, 6),
        "ratio": round(width / height, 6),
    }


def selected_lines(lines, left, top, right, bottom):
    return sorted(
        (line for line in lines if left <= line[0] < right and top <= line[1] < bottom),
        key=lambda line: (line[1], line[0]),
    )


def question_text(lines):
    statement = []
    options = {}
    current = None
    for _, _, _, _, text in lines:
        if SECTION.match(text) or HEADING.match(text) or re.fullmatch(r"[A-E]", text):
            continue
        match = re.match(r"^([A-E])\s*\t\s*(\S.*)$", text)
        if match:
            current, content = match.groups()
            if current in options:
                return "\n".join(statement), None
            options[current] = content
        elif current:
            options[current] += " " + text
        else:
            statement.append(text)
    return "\n".join(statement), options if list(options) == list("ABCDE") else None


def sanitize(value):
    return re.sub(r"[\x00-\x08\x0b-\x1f\x7f]", "", value)


def extract_page(page):
    width = page.rect.width
    mid = width / 2
    left_margin = width * .043
    right_margin = width * .957
    bottom = page.rect.height - 35
    lines = page_lines(page)
    columns = [[], []]
    for line in lines:
        match = HEADING.match(line[4])
        if match:
            columns[int(line[0] > mid)].append((line[1], int(match[1])))
    for column in columns:
        column.sort()

    image_boxes = [
        image["bbox"] for image in page.get_image_info()
        if image["bbox"][0] >= left_margin and image["bbox"][2] <= right_margin
    ]

    records = []
    for column_index, column in enumerate(columns):
        for index, (y, number) in enumerate(column):
            top = y - 2
            end = column[index + 1][0] - 2 if index + 1 < len(column) else bottom
            left = mid if column_index else left_margin
            right = right_margin if column_index else mid
            includes_columns = False
            if not column_index and not columns[1]:
                horizontal = selected_lines(lines, left, top, right, end)
                wide = any(line[2] > mid + 10 for line in horizontal)
                wide = wide or any(top <= box[1] < end and box[0] < mid < box[2] for box in image_boxes)
                if wide:
                    right = right_margin
                    includes_columns = True

            segments = [(left, top, right, end)]
            if not column_index and index == len(column) - 1 and not includes_columns:
                right_end = columns[1][0][0] - 2 if columns[1] else bottom
                right_content = selected_lines(lines, mid, 60, right_margin, right_end)
                has_content = any(not SECTION.match(line[4]) for line in right_content)
                has_image = any(box[0] >= mid and box[1] < right_end for box in image_boxes)
                if has_content or has_image:
                    segments.append((mid, 60, right_margin, right_end))

            readable = []
            for segment in segments:
                readable.extend(selected_lines(lines, *segment))
            statement, options = question_text(readable)
            item = {
                "number": number,
                "page": page.number + 1,
                "crop": normalized_crop(page, *segments[0]),
            }
            if statement:
                item["text"] = sanitize(statement)
            # Display numeric and diagram-based answer options from the PDF image.
            if options and all(re.search(r"[A-Za-zÀ-ÿ]{3,}", value) and sanitize(value) == value
                               and not re.search(r"[=×÷<>±∑]", value) for value in options.values()):
                item["options"] = options
            if len(segments) > 1:
                item["continuation"] = [
                    {"page": item["page"], "crop": normalized_crop(page, *segment)}
                    for segment in segments[1:]
                ]
            records.append(item)
    return records


def exam_entry(year, day, consulted):
    directory = ROOT / f"{year}-day{day}"
    booklet = directory / "prova.pdf"
    key = directory / "gabarito.pdf"
    answers = answer_key(key, year, day)
    doc = fitz.open(booklet)
    version = 1 if day == 1 else 7
    cover = " ".join(doc[0].get_text().split())
    duration_text = "cinco horas e trinta minutos" if day == 1 else "cinco horas"
    if f"{day}º DIA" not in cover or duration_text not in cover:
        raise ValueError(f"Capa inesperada: {booklet}")
    page_two = " ".join(doc[1].get_text().split())
    version_marker = re.compile(fr"Caderno\s*{version}\b", re.I)
    if not version_marker.search(page_two) or "AZUL" not in page_two:
        raise ValueError(f"Caderno não encontrado no rodapé: {booklet}")

    questions = []
    essay_pages = []
    seen = collections.Counter()
    for page in doc:
        if page.number == 0:
            continue
        if "PROPOSTA DE REDAÇÃO" in page.get_text():
            essay_pages.append(page.number + 1)
        for question in extract_page(page):
            number = question["number"]
            language = ""
            if day == 1 and number <= 5:
                language = "en" if seen[number] == 0 else "es"
            question_id = f"{number}-{language}" if language else str(number)
            seen[number] += 1
            answer = answers.pop(question_id)
            area = (
                ("Linguagens" if number <= 45 else "Ciências Humanas") if day == 1 else
                ("Ciências da Natureza" if number <= 135 else "Matemática")
            )
            questions.append({
                **question,
                "id": question_id,
                "language": language,
                "area": area,
                "key": answer,
                "difficulty": "Sem classificação",
            })

    if answers or len(questions) != (95 if day == 1 else 90) or len(essay_pages) != (1 if day == 1 else 0):
        raise ValueError(f"Caderno incompleto: {booklet}")
    expected_order = list(range(1, 6)) * 2 + list(range(6, 91)) if day == 1 else list(range(91, 181))
    if [question["number"] for question in questions] != expected_order:
        raise ValueError(f"Ordem dos enunciados inesperada: {booklet}")
    if day == 1:
        first_en = next(question["page"] for question in questions if question["id"] == "1-en")
        first_es = next(question["page"] for question in questions if question["id"] == "1-es")
        if "inglês" not in doc[first_en - 1].get_text() or "espanhol" not in doc[first_es - 1].get_text():
            raise ValueError(f"Ordem de idiomas inesperada: {booklet}")

    print(f"ENEM {year} dia {day}: {len(questions)} enunciados, {sum('continuation' in q for q in questions)} continuações, "
          f"{sum(q['key'] == 'X' for q in questions)} anuladas")
    return {
        "id": f"enem-{year}-dia-{day}",
        "meta": {
            "institution": "Inep",
            "exam": "ENEM",
            "year": year,
            "day": day,
            "duration": 330 if day == 1 else 300,
            "count": 90,
            "edition": "Regular",
            "phase": "Aplicação regular",
            "version": f"Caderno {version} — Azul",
            "bookletSource": f"{SOURCE}{year}_PV_impresso_D{day}_CD{version}.pdf",
            "keySource": f"{SOURCE}{year}_GB_impresso_D{day}_CD{version}.pdf",
            "consulted": consulted,
            "essay": day == 1,
            "alternatives": "ABCDE",
            "scoring": "Acertos entre questões válidas. Questões anuladas ficam fora do denominador.",
        },
        "booklet": booklet.relative_to(ROOT).as_posix(),
        "key": key.relative_to(ROOT).as_posix(),
        "pageCount": len(doc),
        "essayPage": essay_pages[0] if essay_pages else None,
        "questions": sorted(questions, key=lambda row: (row["number"], row["language"])),
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--consulted", required=True, help="Data da conferência, no formato YYYY-MM-DD.")
    parser.add_argument("--output", type=Path, required=True, help="Arquivo JSON a escrever.")
    parser.add_argument("exams", nargs="+", help="Provas no formato YYYY-DIA, por exemplo, 2023-1.")
    args = parser.parse_args()
    exams = [tuple(map(int, value.split("-"))) for value in args.exams]
    result = [exam_entry(year, day, args.consulted) for year, day in exams]
    args.output.write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
