#!/usr/bin/env python3
"""Validate and index archived Unesp booklets from their original PDF layout."""

from argparse import ArgumentParser
from datetime import datetime
from hashlib import sha256
import json
from pathlib import Path
import re
from urllib.parse import quote

import fitz

CATALOG = Path(__file__).resolve().parents[1] / "catalog"
MIRROR = "https://raw.githubusercontent.com/diogopelaes/provas-vestibulares/1f4fc673c24b8e4134edb4925030a3afc081e5ed/"
PROCESSES = {2022: "VNSP2105", 2023: "VNSP2206", 2024: "VNSP2303", 2025: "VNSP2404", 2026: "VNSP2504"}
HEADING = re.compile(r"QUESTÃO\s+(\d{2})")
CHOICE = re.compile(r"\(([A-E])\)\s*(.*)")
SUPPORT = re.compile(
    r"(?:Para responder|(?:Leia|Examine)\b.{0,230}?\bresponder)\b.{0,70}?"
    r"\bquestões\s+(?:de\s+)?(\d{1,2})\s+(?:a|e)\s+(\d{1,2})\b",
    re.I,
)
SHARED_TEXTS = {
    (2022, 1): [(2, 8), (11, 14), (16, 19), (21, 27), (29, 30)],
    (2023, 1): [(2, 7), (9, 12), (14, 19), (21, 26), (27, 29)],
    (2024, 1): [(1, 5), (7, 8), (10, 12), (13, 16), (18, 20), (21, 26), (27, 29)],
    (2025, 1): [(1, 7), (9, 11), (13, 15), (16, 20), (21, 26), (27, 28), (29, 30), (33, 34), (35, 36), (37, 38)],
    (2026, 1): [(1, 5), (7, 11), (13, 17), (18, 19), (21, 22), (23, 28), (33, 34)],
    (2026, 2): [(26, 28), (29, 30), (31, 32), (33, 34), (35, 36)],
}
EXPECTED_SHA256 = {
    "unesp-2022-fase-1": (
        "df4467ac48e5e78ccf087d92fc7f1c8ec5bdda3981db6e4c4119d8c623f38f93",
        "235a3e81321ad38c0cf1ed0d41e0769594a48786de297a3169e2eed9c0dab0da",
    ),
    "unesp-2023-fase-1": (
        "372ea0808d59ffb5936479d772ef6f0230e42dd8975aefb5a65487151a3cbc11",
        "7efe9a394bcc71c1a4316ed7787dfd5802071d4710c1fdcab5997bd66a268ee8",
    ),
    "unesp-2024-fase-1": (
        "d92735849ccb740d8a22e8f17a37e6422779deb22d113dbdf7b35a696e1201c6",
        "a2f863f9d05a6dc8bee5a6440faadf12256e55825eb10e96c42e49f0cee7e565",
    ),
    "unesp-2025-fase-1": (
        "b2702765445da4a833b6fa06bad063b8d9b4fb9c00773a6f5184f178e43266fa",
        "a70664a5827116c0b90dc3b187c13fe97d942c76ef9660c9812ef36da0ecceaf",
    ),
    "unesp-2026-fase-1": (
        "fda4e93aa4b1db96dd07fca3905fd7a254262087da5ddfd44b0f26f742a8a8d0",
        "6fb7957cffb60cc75dcc705629d4e49fdc5092d382a31a84e4edd04dfd00519a",
    ),
    "unesp-2024-fase-2-dia-1": ("d77a85de45227d14b73f360cfc709d132eeeacea1cd2212545a34da8b5bf4820",),
    "unesp-2025-fase-2-dia-1": ("ba5e6d47fc8061b89820a721c279444056cb5ff7b03489fc1b7d9ee8927abe67",),
    "unesp-2026-fase-2-dia-2": ("ad8a838cc7f992a1408231e20ac374d0db238ac45d5029b159e5aef6629851d9",),
}
AREAS = {
    "Português": "Linguagens",
    "Inglês": "Linguagens",
    "História": "Ciências Humanas",
    "Geografia": "Ciências Humanas",
    "Filosofia": "Ciências Humanas",
    "Sociologia": "Ciências Humanas",
    "Biologia": "Ciências da Natureza",
    "Química": "Ciências da Natureza",
    "Física": "Ciências da Natureza",
    "Matemática": "Matemática",
}


def subject_for(year, phase, day, number):
    """Editorial grouping by the main skill assessed, separate from Vunesp's wording."""
    if phase == 2:
        if day == 2:
            return "Português" if number <= 32 else "Inglês"
        ranges = [(4, "História"), (8, "Geografia"), (12, "Filosofia"), (15, "Biologia"),
                  (18, "Química"), (21, "Física"), (24, "Matemática")]
    else:
        english = 19 if year in (2022, 2023) else 20
        history = {2022: 43, 2023: 41, 2024: 41, 2025: 43, 2026: 42}[year]
        editorial = {
            2022: {20: "Inglês", 59: "Filosofia", 60: "Filosofia"},
            2023: {55: "Filosofia", 56: "Filosofia", 57: "Filosofia", 58: "Sociologia", 59: "Sociologia", 60: "Sociologia"},
            2024: {55: "Filosofia", 56: "Filosofia", 57: "Filosofia", 58: "Sociologia", 59: "Sociologia", 60: "Filosofia"},
            2025: {55: "Filosofia", 56: "Sociologia", 57: "Sociologia", 58: "Filosofia", 59: "Filosofia", 60: "Filosofia"},
            2026: {55: "Filosofia", 56: "Filosofia", 57: "Sociologia", 58: "Filosofia", 59: "Sociologia", 60: "Sociologia"},
        }
        if number in editorial[year]:
            return editorial[year][number]
        ranges = [(english, "Português"), (30, "Inglês"), (history, "História"), (54, "Geografia"),
                  (60, "Filosofia"), (68, "Biologia"), (75, "Química"), (82, "Física"), (90, "Matemática")]
    return next(subject for end, subject in ranges if number <= end)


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


def read_columns(document, objective):
    """Recover order by column and vertical position, as in the printed booklet."""
    columns = {}
    for page in list(document)[1:]:
        width, height = page.rect.width, page.rect.height
        bounds = [(24, width / 2), (width / 2, width - 23)] if objective else [(20, width - 20)]
        region = {index: [] for index in range(len(bounds))}
        blocks = page.get_text("dict", flags=fitz.TEXTFLAGS_DICT & ~fitz.TEXT_PRESERVE_IMAGES)["blocks"]
        for block in blocks:
            for line in block.get("lines", ()):
                x, y, _, bottom = line["bbox"]
                text = "".join(span["text"] for span in line["spans"])
                text = re.sub(r"[\x00-\x08\x0b-\x1f\x7f]", "", text).strip()
                if not (text and 18 <= y < height - 33 and line["dir"][0] > .8):
                    continue
                column = int(x >= width / 2) if objective else 0
                if x >= bounds[column][0]:
                    region[column].append((x, y, bottom, text))
        for column, (left, right) in enumerate(bounds):
            columns[(page.number + 1, column)] = {
                "lines": sorted(region[column], key=lambda line: (line[1], line[0])),
                "page": page, "left": left, "right": right, "bottom": height - 31,
            }
    return columns


def find_events(columns, expected_ranges):
    headings = {}
    supports = {}
    for (page, column), section in columns.items():
        lines = section["lines"]
        for index, (_, y, _, text) in enumerate(lines):
            if match := HEADING.fullmatch(text):
                number = int(match.group(1))
                if number in headings:
                    raise ValueError(f"Questão repetida: {number}")
                headings[number] = (page, column, y)
            # Multi-line captions occasionally break between the word “questões” and its range.
            intro = re.sub(r"(?<=\w)- (?=\w)", "", " ".join(line[3] for line in lines[index:index + 6]))
            if match := SUPPORT.match(intro):
                numbers = tuple(map(int, match.groups()))
                if numbers in expected_ranges:
                    supports.setdefault(numbers, (page, column, y))
    if set(supports) != set(expected_ranges):
        raise ValueError(f"Textos de apoio não encontrados: {sorted(set(expected_ranges) - set(supports))}")
    return headings, supports


def source_segments(columns, start, stop):
    """Return crops and text spanning a question or an explicitly linked shared text."""
    segments = []
    lines = []
    for location, section in columns.items():
        if location < start[:2] or location > stop[:2]:
            continue
        top = max(17, start[2] - 2) if location == start[:2] else 18
        bottom = stop[2] - 2 if location == stop[:2] else section["bottom"]
        if bottom <= top:
            continue
        at_location = [line[3] for line in section["lines"] if top <= line[1] < bottom]
        if not at_location:
            continue
        if all("Os rascunhos" in line or "NÃO ASSINE" in line or re.fullmatch(r"[\dA-Z ]{1,10}", line)
               for line in at_location):
            continue
        segments.append({
            "page": location[0],
            "crop": normalized_crop(section["page"], section["left"], top, section["right"], bottom),
        })
        lines.extend(at_location)
    return segments, lines


def answer_choices(lines):
    options = {}
    statement = []
    current = None
    for text in lines:
        if HEADING.fullmatch(text):
            continue
        if match := CHOICE.fullmatch(text):
            current = match.group(1)
            if current in options:
                raise ValueError(f"Alternativa repetida: {current}")
            options[current] = match.group(2).strip()
        elif current:
            options[current] += " " + text
        else:
            statement.append(text)
    if "".join(options) != "ABCDE":
        raise ValueError(f"Alternativas encontradas: {list(options)}")
    return statement, {letter: value.strip() for letter, value in options.items()}


def parsed_key(path, process, booklet_code):
    with fitz.open(path) as document:
        text = "\n".join(page.get_text() for page in document)
    if not re.search(r"VERSÃO\s+1", text, re.I) or process not in text or not re.search(
        rf"{booklet_code}\.\s+PROVA DE CONHECIMENTOS GERAIS", text, re.I
    ):
        raise ValueError(f"Gabarito de outra edição ou caderno: {path}")
    match = re.search(r"\b\d{2}\.\d{2}\.\d{4}\b", text)
    date = datetime.strptime(match.group(0), "%d.%m.%Y").date().isoformat() if match else None
    entries = re.findall(r"(?<!\d)(\d{1,2})\s*[-–]\s*([A-E]|ANULADA?|\*)(?=\s|$)", text, re.I)
    if [int(number) for number, _ in entries] != list(range(1, 91)):
        raise ValueError(f"Numeração do gabarito fora de ordem ou incompleta: {path}")
    return {int(number): answer.upper() if answer.upper() in "ABCDE" else "X" for number, answer in entries}, date


def checked_document(path, mirror_path, official_url, expected_hash):
    actual_hash = sha256(path.read_bytes()).hexdigest()
    if actual_hash != expected_hash:
        raise ValueError(f"SHA-256 divergente: {path}")
    return {
        "file": path.relative_to(CATALOG).as_posix(),
        "sha256": actual_hash,
        "officialUrl": official_url,
        "mirrorUrl": MIRROR + quote(mirror_path),
    }


def entry(year, phase, day):
    objective = phase == 1
    process = PROCESSES[year]
    record_id = f"unesp-{year}-fase-{phase}" + (f"-dia-{day}" if not objective else "")
    directory = CATALOG / record_id
    official_url = f"https://www.vunesp.com.br/{process}"
    booklet_code = "002" if year == 2022 or not objective else "001"
    if not objective and day == 2:
        booklet_code = "003"
    booklet = directory / "prova.pdf"
    key = directory / "gabarito.pdf"
    expected_hashes = EXPECTED_SHA256[record_id]
    mirror_path = f"media/UNESP/{phase}ª Fase/UNESP_{year}_{2 if year == 2026 and not objective else 1}Fase"
    documents = {"booklet": checked_document(booklet, mirror_path + ".pdf", official_url, expected_hashes[0])}
    date = None
    answers = {}
    if objective:
        documents["key"] = checked_document(key, mirror_path + "_gab.pdf", official_url, expected_hashes[1])
        answers, date = parsed_key(key, process, booklet_code)

    with fitz.open(booklet) as document:
        cover = " ".join(document[0].get_text().split())
        cover_match = re.search(r"Questões\s+(\d+)\s*[–-]\s*(\d+)", cover)
        if not (f"VESTIBULAR {year}" in cover and f"{booklet_code}. Prova de Conhecimentos" in cover and
                "duração total de 5h" in cover and cover_match and
                any(process.lower() in page.get_text().lower() for page in list(document)[1:4])):
            raise ValueError(f"Capa ou processo não conferem: {booklet}")
        initial, final = map(int, cover_match.groups())
        count = final - initial + 1
        declared = re.search(r"contém\s+(\d+)\s+questões\s+(objetivas|discursivas)", cover)
        if not declared or int(declared[1]) != count or objective != (declared[2] == "objetivas"):
            raise ValueError(f"Contagem declarada divergente: {booklet}")
        essay = "uma proposta de redação" in cover
        essay_page = next((page.number + 1 for page in document if re.search(r"^REDAÇÃO\s*$", page.get_text(), re.M)), None)
        if essay != (essay_page is not None):
            raise ValueError(f"Proposta de redação ausente ou inesperada: {booklet}")
        columns = read_columns(document, objective)
        headings, supports = find_events(columns, SHARED_TEXTS.get((year, phase), []))
        if list(headings) != list(range(initial, final + 1)):
            raise ValueError(f"Questões ausentes ou fora de ordem: {booklet} {list(headings)}")

        events = sorted(set(headings.values()) | set(supports.values()))
        boundaries = dict(zip(events, events[1:]))
        linked_texts = {}
        for (first, last), start in supports.items():
            if boundaries.get(start) != headings[first]:
                raise ValueError(f"Texto de apoio não precede a questão {first}: {booklet}")
            segments, _ = source_segments(columns, start, headings[first])
            for number in range(first, last + 1):
                linked_texts[number] = segments

        questions = []
        for number, start in headings.items():
            if number == final or not objective:
                # In the printed second phase there is one question per page.
                stop = (*start[:2], columns[start[:2]]["bottom"])
            else:
                stop = boundaries[start]
            segments, lines = source_segments(columns, start, stop)
            primary, *continuation = segments
            subject = subject_for(year, phase, day, number)
            row = {
                "id": str(number), "number": number, "language": "", "area": AREAS[subject],
                "subject": subject, "difficulty": "Sem classificação", **primary,
                "key": answers.get(number),
            }
            if objective:
                try:
                    statement, choices = answer_choices(lines)
                except ValueError as error:
                    raise ValueError(f"{record_id}, questão {number}: {error}") from error
                # Formulas and illustrated alternatives always remain available in the original crop.
                clean_options = all(len(value) > 1 and not re.search(r"\uFFFD|[=><÷±∑]", value) for value in choices.values())
                if clean_options and number <= 60:
                    row["options"] = choices
                row["text"] = "\n".join(statement)
            else:
                row["type"] = "discursive"
                row["text"] = "\n".join(text for text in lines if not HEADING.fullmatch(text))
            if continuation:
                row["continuation"] = continuation
            if number in linked_texts:
                row["context"] = linked_texts[number]
            questions.append(row)

        meta = {
            "institution": "Vunesp",
            "exam": "Unesp",
            "year": year,
            "edition": "Vestibular de ingresso",
            "applicationDate": date,
            "phase": f"{phase}ª fase",
            "day": day,
            "duration": 300,
            "count": count,
            "questionStart": initial,
            "format": "objective" if objective else "discursive",
            "areas": list(dict.fromkeys(row["area"] for row in questions)),
            "version": "Caderno " + booklet_code + (" · versão 1" if objective else ""),
            "bookletSource": official_url,
            "keySource": official_url if objective else None,
            "keyVersion": "Versão 1 (publicação original)" if objective else None,
            "reviewStatus": "Caderno e gabarito de mesma edição conferidos" if objective else "Caderno discursivo conferido",
            "canonicalId": record_id,
            "consulted": "2026-11-28",
            "essay": essay,
            "alternatives": "ABCDE",
            "scoring": "Acertos entre questões válidas." if objective else "Respostas discursivas sem nota automática.",
        }
        if year == 2022 and objective:
            meta["version"] += " · Exatas e Humanidades"

        return {
            "id": record_id,
            "meta": meta,
            "booklet": documents["booklet"]["file"],
            "key": documents["key"]["file"] if objective else None,
            "documents": documents,
            "pageCount": len(document),
            "essayPage": essay_page,
            "questions": questions,
        }


def main():
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("--verify", action="store_true", help="Compare a extração com o manifesto salvo sem modificá-lo.")
    arguments = parser.parse_args()
    entries = [entry(year, 1, 1) for year in PROCESSES] + [
        entry(2024, 2, 1), entry(2025, 2, 1), entry(2026, 2, 2),
    ]
    reference = CATALOG / "vunesp.json"
    payload = json.dumps(entries, ensure_ascii=False, indent=2) + "\n"
    if arguments.verify:
        if reference.read_text(encoding="utf-8") != payload:
            raise ValueError("O manifesto salvo difere dos documentos verificados.")
    else:
        reference.write_text(payload, encoding="utf-8")
    for record in entries:
        print(f"{record['id']}: {len(record['questions'])} questões, {record['pageCount']} páginas")


if __name__ == "__main__":
    main()
