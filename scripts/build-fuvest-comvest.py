#!/usr/bin/env python3
"""Conferir os cadernos FUVEST e Comvest locais e gerar os registros do catálogo."""

import argparse
import hashlib
import json
import re
import subprocess
from pathlib import Path

import fitz

CATALOG = Path(__file__).resolve().parents[1] / "catalog"
MIRROR = "https://github.com/diogopelaes/provas-vestibulares/blob/1f4fc673c24b8e4134edb4925030a3afc081e5ed/media/"
ARCHIVES = {
    "fuvest": "https://www.fuvest.br/acervo-vestibular/",
    "unicamp": "https://www.comvest.unicamp.br/vestibulares-anteriores/",
}
LETTERS = {"fuvest": "ABCDE", "unicamp": "ABCD"}
FIRST_COUNTS = {"fuvest": 90, "unicamp": 72}
SECOND_AREAS = {
    2022: [(2, "Ciências Humanas"), (4, "Ciências da Natureza"), (10, "Matemática"), (16, "Física"), (22, "Química")],
    2023: [(6, "Matemática"), (8, "Ciências Humanas"), (14, "Física"), (20, "Química")],
    2024: [(2, "Ciências Humanas"), (8, "Matemática"), (14, "Física"), (20, "Química")],
    2025: [(2, "Ciências Humanas"), (8, "Matemática"), (14, "Física"), (20, "Química")],
}
COMMON = re.compile(r"(?:textos?|questões).*?questões?\s+([\d, eàa]+)", re.I)
PAGE_FOOTER = re.compile(r"^(?:Concurso Vestibular FUVEST|UNICAMP VESTIBULAR|#+)", re.I)
BAD_CHARACTERS = re.compile(r"[\x00-\x08\x0b-\x1f\x7f\ufffd]")
MATHEMATICAL = re.compile(r"[=×÷<>±∑√½²³]|[\U0001d400-\U0001d7ff]")


def pdf_layout(path):
    return subprocess.run(
        ["pdftotext", "-layout", str(path), "-"],
        check=True, capture_output=True, encoding="utf-8",
    ).stdout.split("\f")


def title(text):
    return " ".join(text.split())


def fuvest_key(path, version):
    content = pdf_layout(path)[0]
    editions = re.search(r"1ª FASE\s*-\s*(\d\d)/(\d\d)/(\d{4})", content)
    if not editions:
        raise ValueError(f"Data de aplicação ausente: {path.name}")
    day, month, year = editions.groups()
    versions = re.findall(r"\bPROVA\s+([A-Z]\d?)\b", content)
    column = versions.index(version) * 4
    result = {}
    for line in content.splitlines():
        row = line.split()
        if not row or not row[0].isdigit() or len(row) != len(versions) * 4:
            continue
        number = int(row[0])
        for position, expected in [(column, number), (column + 2, number + 45)]:
            if int(row[position]) != expected or expected in result:
                raise ValueError(f"Colunas de gabarito divergentes: {path.name}, {line}")
            result[expected] = valid_letter(row[position + 1], "fuvest")
    if sorted(result) != list(range(1, 91)):
        raise ValueError(f"Gabarito FUVEST incompleto: {path.name}")
    key_version = re.search(r"retificado em (\d\d/\d\d/\d{4})", content, re.I)
    return result, f"{year}-{month}-{day}", (f"Retificado em {key_version[1]}" if key_version else "Gabarito publicado")


def unicamp_key(path, version):
    for page in pdf_layout(path):
        match = re.search(r"\bPROVAS\s+([A-Z]\s*e\s*[A-Z])\b", page)
        if not match or re.sub(r"\s+", "", match[1]) != version:
            continue
        result = {}
        for line in page.splitlines():
            row = line.split()
            if not row or not row[0].isdigit() or len(row) != 8:
                continue
            index = int(row[0])
            for position in range(4):
                number = int(row[position * 2])
                if number != index + position * 18 or number in result:
                    raise ValueError(f"Colunas do gabarito divergentes: {path.name}, {line}")
                result[number] = valid_letter(row[position * 2 + 1], "unicamp")
        if sorted(result) != list(range(1, 73)):
            raise ValueError(f"Gabarito Comvest incompleto: {path.name}")
        return result, None, "Gabarito publicado pela Comvest"
    raise ValueError(f"Caderno {version} ausente em {path.name}")


def valid_letter(value, board):
    if value == "*":
        return "X"
    if len(value) != 1 or value not in LETTERS[board]:
        raise ValueError(f"Letra inesperada no gabarito de {board}: {value}")
    return value


def text_lines(page):
    blocks = page.get_text("dict", flags=fitz.TEXTFLAGS_DICT & ~fitz.TEXT_PRESERVE_IMAGES)["blocks"]
    for block in blocks:
        for line in block.get("lines", []):
            if line["dir"][0] < .9 or not line["spans"]:
                continue
            text = "".join(span["text"] for span in line["spans"]).strip()
            x, y, right, bottom = line["bbox"]
            if text and 22 <= y and bottom <= page.rect.height - 10 and not PAGE_FOOTER.match(text):
                yield (x, y, right, bottom, text, line["spans"][0]["font"], line["spans"][0]["size"])


def heading(line, board, year):
    x, _, _, _, text, font, size = line
    if board == "unicamp":
        match = re.fullmatch(r"QUESTÃO\s*(\d+)", text, re.I)
    elif year >= 2025:
        match = re.fullmatch(r"\{\s*(\d+)\s*\}", text)
    else:
        match = re.fullmatch(r"(\d{2})", text) if size >= 12 and font in {"Arial", "Gadugi,Bold"} and (26 <= x <= 37 or 308 <= x <= 318) else None
    return int(match[1]) if match else None


def normalized_crop(page, left, top, right, bottom):
    width, height = right - left, bottom - top
    return {
        "x": round(left / page.rect.width, 6), "y": round(top / page.rect.height, 6),
        "width": round(width / page.rect.width, 6), "height": round(height / page.rect.height, 6),
        "ratio": round(width / height, 6),
    }


def part_lines(lines, left, top, right, bottom):
    return sorted(
        (line for line in lines if left <= line[0] < right and top <= line[1] < bottom),
        key=lambda line: (line[1], line[0]),
    )


def start_common(text):
    match = COMMON.search(text)
    if not match:
        return []
    numbers = [int(value) for value in re.findall(r"\d+", match[1])]
    if len(numbers) == 2 and re.search(r"\d\s*[aà]\s*\d", match[1]):
        numbers = list(range(numbers[0], numbers[1] + 1))
    return numbers


def objective_rows(document, board, year, key):
    """Walk columns in reading order and retain spillovers and shared source material."""
    records = {}
    shared = {}
    active = None
    shared_for = []
    for page in list(document)[1:]:
        lines = list(text_lines(page))
        if not lines or all(line[4] == "RASCUNHO" for line in lines):
            continue
        middle = page.rect.width / 2
        markers = [(line[0], line[1], heading(line, board, year)) for line in lines]
        question_markers = [item for item in markers if item[2] is not None]
        ranges = [item[2] for item in question_markers]
        if not ranges and not records:
            continue
        # Wide layouts can mix columns and graphics. Keep the full source page in those cases.
        wide = any(line[0] < middle - 20 < middle + 12 < line[2] for line in lines
                   if line[3] - line[1] < 23 and not start_common(line[4]))
        if wide and question_markers:
            if any(22 <= line[1] < min(marker[1] for marker in question_markers) - 3 for line in lines):
                if shared_for:
                    for reference in shared_for:
                        shared.setdefault(reference, []).append({"page": page.number + 1})
                elif active:
                    active["parts"].append({"page": page.number + 1})
            shared_for = []
            for _, _, number in sorted(question_markers, key=lambda marker: marker[2]):
                if number in records:
                    raise ValueError(f"Questão duplicada: {board} {year} {number}")
                active = records[number] = {"parts": [{"page": page.number + 1}], "lines": []}
            for line in lines:
                for number in start_common(line[4]):
                    shared.setdefault(number, []).append({"page": page.number + 1})
            continue
        images = [image["bbox"] for image in page.get_image_info()
                  if image["bbox"][2] - image["bbox"][0] >= 40 and image["bbox"][3] - image["bbox"][1] >= 25]
        for left, right in [(18, middle), (middle, page.rect.width - 18)]:
            start, bottom = 25, page.rect.height - 19
            in_column = part_lines(lines, left, start, right, bottom)
            transitions = []
            for line in in_column:
                number = heading(line, board, year)
                common = start_common(line[4])
                if number is not None or common:
                    transitions.append((line[1], number, common))
            transitions.append((bottom, None, []))
            for end, number, common in transitions:
                extracted = part_lines(in_column, left, start, right, end)
                illustrated = any(left <= box[0] < right and start <= box[1] < end for box in images)
                if (extracted or illustrated) and end - start > 6:
                    part = {"page": page.number + 1, "crop": normalized_crop(page, left, start, right, end - 1)}
                    if shared_for:
                        for reference in shared_for:
                            shared.setdefault(reference, []).append(part)
                    elif active:
                        active["parts"].append(part)
                        active["lines"].extend(line[4] for line in extracted)
                if number is not None:
                    if number in records:
                        raise ValueError(f"Questão duplicada: {board} {year} {number}")
                    active = records[number] = {"parts": [], "lines": []}
                    shared_for = []
                if common:
                    active = None
                    shared_for = common
                start = end

    expected = list(range(1, FIRST_COUNTS[board] + 1))
    if sorted(records) != expected or list(records) != expected:
        raise ValueError(f"Numeração de caderno divergente: {board} {year}. Faltam {sorted(set(expected)-records.keys())}; ordem {list(records)}")

    result = []
    for number, raw in records.items():
        if not raw["parts"]:
            raise ValueError(f"Questão sem página: {board} {year}, {number}")
        primary, *continuation = raw["parts"]
        statement, options = read_options(raw["lines"], board)
        row = {
            **primary, "id": str(number), "number": number, "language": "",
            "area": "Conhecimentos gerais", "key": key[number], "difficulty": "Sem classificação",
        }
        support = [part for part in shared.get(number, []) if part != primary]
        if support:
            row["context"] = support
        if continuation:
            distinct_pages = {primary["page"]}
            parts = []
            for part in continuation:
                if part["page"] not in distinct_pages or ("crop" in row and "crop" in part):
                    if part not in parts:
                        parts.append(part)
                distinct_pages.add(part["page"])
            if parts:
                row["continuation"] = parts
        if statement and "crop" in row:
            row["text"] = statement
        if options and "crop" in row:
            row["options"] = options
        result.append(row)

    verify_alternatives(document, board, year, result)
    return result


def verify_alternatives(document, board, year, rows):
    """Require each answer label in the source page sequence displayed for the item."""
    for row in rows:
        texts = []
        for part in [row, *row.get("continuation", [])]:
            page = document[part["page"] - 1]
            crop = part.get("crop")
            if crop:
                width, height = page.rect.width, page.rect.height
                clip = fitz.Rect(
                    (crop["x"] - .001) * width, (crop["y"] - .002) * height,
                    (crop["x"] + crop["width"] + .001) * width,
                    (crop["y"] + crop["height"] + .002) * height,
                )
                texts.append(page.get_text(clip=clip))
            else:
                texts.append(page.get_text())
        text = "\n".join(texts)
        for letter in LETTERS[board]:
            pattern = fr"\(\s*{letter}\s*\)" if board == "fuvest" else fr"\b{letter.lower()}\s*\)"
            if not re.search(pattern, text):
                raise ValueError(f"Alternativa {letter} ausente na fonte da questão {row['id']}: {board} {year}")


def read_options(lines, board):
    if not lines:
        return "", None
    # Some figures place labels independently of text. Keep original image if the extraction is fragmentary.
    option_pattern = re.compile(r"^\(([A-E])\)\s*(.*)" if board == "fuvest" else r"^([a-d])\)\s*(.*)")
    alternatives = {}
    statement = []
    current = None
    for index, text in enumerate(lines):
        if index == 0:
            continue
        match = option_pattern.match(text)
        if match:
            letter = match[1].upper()
            if letter in alternatives:
                return "", None
            current = letter
            alternatives[current] = match[2]
        elif current:
            alternatives[current] += " " + text
        else:
            statement.append(text)
    valid = (
        list(alternatives) == list(LETTERS[board]) and
        all(value.strip() and not BAD_CHARACTERS.search(value) and not MATHEMATICAL.search(value)
            for value in alternatives.values())
    )
    return BAD_CHARACTERS.sub("", "\n".join(statement)), alternatives if valid else None


def second_unicamp(document, year):
    # The fields and ranges are printed on the first page of the Exatas/Tecnológicas booklet.
    areas = SECOND_AREAS[year]
    by_number = {}
    for page in list(document)[2:areas[-1][0] + 2]:
        number = page.number - 1
        if not any(re.match(fr"^{number}\.\s*(?!\d\.)", line[4]) for line in text_lines(page)):
            raise ValueError(f"Enunciado esperado ausente: Unicamp {year}, questão {number}")
        if number in by_number:
            raise ValueError(f"Questão discursiva duplicada: Unicamp {year} {number}")
        area = next(label for bound, label in areas if number <= bound)
        by_number[number] = {
            "id": str(number), "number": number, "language": "", "area": area, "subject": area,
            "type": "discursive", "key": None, "difficulty": "Sem classificação", "page": page.number + 1,
        }
    if sorted(by_number) != list(range(1, areas[-1][0] + 1)):
        raise ValueError(f"Caderno discursivo incompleto: Unicamp {year}, {sorted(by_number)}")
    return list(by_number.values())


def mirror_links(board, year, phase):
    if board == "fuvest":
        directory = "USP"
        prefix = "FEVEST" if phase == 1 else "FUVEST"
    else:
        directory = prefix = "UNICAMP"
    name = f"{MIRROR}{directory}/{phase}%C2%AA%20Fase/{prefix}_{year}_{phase}Fase"
    return name + ".pdf", name + "_gab.pdf"


def exam_entry(board, year, phase, consulted):
    exam_id = f"{board}-{year}-fase-{phase}" + ("-dia-2-exatas" if phase == 2 else "")
    directory = CATALOG / exam_id
    booklet = directory / "prova.pdf"
    key_path = directory / "gabarito.pdf"
    booklet_mirror, key_mirror = mirror_links(board, year, phase)
    with fitz.open(booklet) as document:
        cover = title(document[0].get_text())
        if str(year) not in cover:
            raise ValueError(f"Edição ausente na capa: {booklet.name}")
        if phase == 2:
            if "ciências exatas" not in cover.casefold() or "cinco horas" not in cover or board != "unicamp":
                raise ValueError(f"Caderno discursivo não reconhecido: {exam_id}")
            questions = second_unicamp(document, year)
            version, date, key_version, duration = "Ciências Exatas / Tecnológicas", None, None, 300
        elif board == "fuvest":
            version = "V1" if year >= 2025 else "V"
            if f"grupo {version}." not in cover or "5 horas" not in cover or "90 questões objetivas" not in cover:
                raise ValueError(f"Caderno FUVEST não reconhecido: {exam_id}")
            key, date, key_version = fuvest_key(key_path, version)
            questions = objective_rows(document, board, year, key)
            duration = 300
        else:
            match = re.search(r"\b(Q\s*e\s*[XYZ])\b", cover)
            if not match or "72 questões" not in cover:
                raise ValueError(f"Caderno Comvest não reconhecido: {exam_id}")
            version = re.sub(r"\s+", "", match[1])
            key, date, key_version = unicamp_key(key_path, version)
            questions = objective_rows(document, board, year, key)
            hours = int(re.search(r"duração total da prova é de (\d) horas", cover)[1])
            duration = hours * 60
        page_count = len(document)

    discursive = phase == 2
    relative_booklet = booklet.relative_to(CATALOG).as_posix()
    record = {
        "id": exam_id,
        "meta": {
            "institution": "FUVEST" if board == "fuvest" else "Comvest",
            "exam": "FUVEST" if board == "fuvest" else "Unicamp",
            "year": year,
            "applicationDate": date,
            "day": 2 if discursive else 1,
            "duration": duration,
            "count": len(questions),
            "edition": "Vestibular",
            "phase": f"{phase}ª fase",
            "version": version.replace("e", " e ") if not discursive and board == "unicamp" else version,
            "keyVersion": key_version,
            "bookletSource": ARCHIVES[board],
            "keySource": ARCHIVES[board] if not discursive else None,
            "bookletMirror": booklet_mirror,
            "keyMirror": key_mirror if not discursive else None,
            "consulted": consulted,
            "verification": "Conferido contra o caderno e gabarito da mesma versão" if not discursive else "Caderno e área conferidos, sem correção oficial incluída",
            "language": "pt-BR",
            "essay": False,
            "format": "discursive" if discursive else "objective",
            "questionStart": 1,
            "alternatives": "" if discursive else LETTERS[board],
            "scoring": "Respostas guardadas para autoavaliação. Sem nota atribuída." if discursive else
                "Acertos entre questões válidas. Questões anuladas ficam fora do denominador.",
        },
        "booklet": relative_booklet,
        "key": key_path.relative_to(CATALOG).as_posix() if not discursive else None,
        "bookletSha256": hashlib.sha256(booklet.read_bytes()).hexdigest(),
        "keySha256": hashlib.sha256(key_path.read_bytes()).hexdigest() if not discursive else None,
        "pageCount": page_count,
        "essayPage": None,
        "questions": questions,
    }
    print(f"{exam_id}: {len(questions)} questões; "
          f"{sum(row['key'] == 'X' for row in questions)} anuladas; "
          f"{sum('continuation' in row for row in questions)} com continuações")
    return record


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--consulted", required=True)
    parser.add_argument("--output", type=Path, default=CATALOG / "fuvest-comvest.json")
    parser.add_argument("exams", nargs="+", help="Exemplo: fuvest-2024-1 unicamp-2024-2")
    arguments = parser.parse_args()
    records = []
    for entry in arguments.exams:
        board, year, phase = entry.split("-")
        records.append(exam_entry(board, int(year), int(phase), arguments.consulted))
    arguments.output.write_text(json.dumps(records, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
