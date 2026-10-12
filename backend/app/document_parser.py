"""Isolated parser: bounded input/output, no DB, network or document execution."""

import csv
import io
import json
import sys
import zipfile
from pathlib import Path

MAX_TEXT = 200_000


def extract(name, data):
    extension = Path(name).suffix.lower()
    parts = []
    if extension in {".docx", ".xlsx"}:
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            if (
                len(archive.infolist()) > 3000
                or sum(z.file_size for z in archive.infolist()) > 25_000_000
            ):
                raise ValueError("Слишком большой распакованный документ")
            if any(
                z.file_size > 10_000_000 or z.file_size > max(z.compress_size, 1) * 200
                for z in archive.infolist()
            ):
                raise ValueError("Слишком высокая степень сжатия документа")
    if extension == ".pdf":
        from pypdf import PdfReader

        reader = PdfReader(io.BytesIO(data))
        if reader.is_encrypted:
            raise ValueError("Сначала снимите пароль с PDF")
        if len(reader.pages) > 200:
            raise ValueError("Не больше 200 страниц")
        for i, page in enumerate(reader.pages, 1):
            parts.append((f"Страница {i}", page.extract_text() or ""))
    elif extension == ".docx":
        from docx import Document

        document = Document(io.BytesIO(data))
        parts = [(f"Абзац {i}", p.text) for i, p in enumerate(document.paragraphs, 1)]
        for i, table in enumerate(document.tables, 1):
            for j, row in enumerate(table.rows, 1):
                parts.append((f"Таблица {i}, строка {j}", " | ".join(c.text for c in row.cells)))
    elif extension == ".xlsx":
        from openpyxl import load_workbook

        workbook = load_workbook(io.BytesIO(data), read_only=True, data_only=True, keep_links=False)
        try:
            for sheet in workbook:
                if sheet.max_row and sheet.max_row > 10000:
                    raise ValueError("Не больше 10 000 строк на лист")
                for i, row in enumerate(sheet.iter_rows(values_only=True), 1):
                    if i > 10000 or len(row) > 100:
                        raise ValueError("Не больше 10 000 строк и 100 столбцов")
                    parts.append(
                        (
                            f"{sheet.title[:100]}, строка {i}",
                            " | ".join(str(v) if v is not None else "" for v in row),
                        )
                    )
        finally:
            workbook.close()
    elif extension in {".txt", ".md", ".csv"}:
        try:
            text = data.decode("utf-8-sig")
        except UnicodeDecodeError:
            text = data.decode("cp1251")
        if extension == ".csv":
            parts = [
                (f"Строка {i}", " | ".join(row))
                for i, row in enumerate(csv.reader(io.StringIO(text)), 1)
            ]
        else:
            parts = [("Текст", text)]
    else:
        raise ValueError("Поддерживаются PDF, DOCX, XLSX, TXT, MD и CSV")
    chunks, total = [], 0
    for locator, text in parts:
        text = text.replace("\x00", "").strip()
        total += len(text)
        if total > MAX_TEXT:
            raise ValueError("Документ превышает 200 000 символов. Разделите его на части.")
        for offset in range(0, len(text), 1600):
            piece = text[offset : offset + 1600].strip()
            if piece:
                chunks.append({"locator": locator, "content": piece})
    if not chunks:
        raise ValueError("Текст не найден. Для сканов сначала выполните распознавание OCR.")
    if len(chunks) > 2000:
        raise ValueError("Слишком много фрагментов. Разделите документ.")
    return chunks


if __name__ == "__main__":
    try:
        raw = sys.stdin.buffer.read(10 * 1024 * 1024 + 1)
        if len(raw) > 10 * 1024 * 1024:
            raise ValueError("Файл больше 10 МБ")
        result = {"chunks": extract(sys.argv[1], raw)}
    except ValueError as exc:
        result = {"error": str(exc)}
    except Exception:
        result = {"error": "Не удалось прочитать документ. Проверьте формат и целостность файла."}
    sys.stdout.buffer.write(json.dumps(result, ensure_ascii=False).encode("utf-8"))
