"""Reading an uploaded answer: what the student is told when there is little text in it."""
import io
import os
import shutil
import threading
from pathlib import Path

if os.environ.get("NODE_ENV") != "test":
    raise RuntimeError("Ranking test fixtures are available only when NODE_ENV=test.")
import fitz
import pytest
from docx import Document
from PIL import Image
from pptx import Presentation

from test_security import SECRET_HEADER, anyio_backend, client  # noqa: F401 (also puts the service on the path)
import sand_flea

SENTENCE = "The checkout service writes the order first and then asks the payment service to charge the card."


def pdf(*pages):
    document = fitz.open()
    for text in pages:
        page = document.new_page()
        if text:
            page.insert_text((40, 60), text, fontsize=8)
    return document.tobytes()


def docx(text):
    document = Document()
    document.add_paragraph(text)
    out = io.BytesIO()
    document.save(out)
    return out.getvalue()


def pptx(slides, picture=False):
    deck = Presentation()
    for text in slides:
        slide = deck.slides.add_slide(deck.slide_layouts[5])
        slide.shapes.title.text = text
        if picture:
            slide.shapes.add_picture(io.BytesIO(png()), 0, 0)
    out = io.BytesIO()
    deck.save(out)
    return out.getvalue()


def png():
    out = io.BytesIO()
    Image.new("RGB", (60, 40), "white").save(out, format="PNG")
    return out.getvalue()


class Vision:
    """Stands in for the provider's client; `answer` is a reply, or an error to raise."""

    def __init__(self, answer):
        self.answer, self.calls, self.options = answer, [], None
        self.chat = self.completions = self

    def with_options(self, **options):
        self.options = options
        return self

    def create(self, **request):
        self.calls.append(request)
        if isinstance(self.answer, Exception):
            raise self.answer
        message = type("Message", (), {"content": self.answer})
        return type("Reply", (), {"choices": [type("Choice", (), {"message": message})]})


@pytest.fixture
def vision(monkeypatch):
    def use(answer):
        stand_in = Vision(answer)
        monkeypatch.setattr(sand_flea, "_vision_client", stand_in)
        return stand_in

    monkeypatch.setattr(sand_flea, "run_tesseract", lambda img: "")
    return use


async def upload(client, content, file_type):
    return await client.post(
        "/extract-document", headers=SECRET_HEADER,
        files={"file": (f"answer.{file_type}", content)}, data={"file_type": file_type},
    )


RETIRED = RuntimeError("Error code: 410 - the model has reached its end of life")


@pytest.mark.anyio
@pytest.mark.parametrize("content,file_type", [
    (pdf("Two words"), "pdf"),
    (pdf("", ""), "pdf"),
    (png(), "png"),
    (pptx(["", "", "", "", "", ""], picture=True), "pptx"),
    (docx(""), "docx"),
], ids=["short pdf", "blank pdf", "image", "slides of pictures", "empty docx"])
async def test_little_text_and_no_vision_model_is_a_clear_422(client, vision, content, file_type):
    vision(RETIRED)
    response = await upload(client, content, file_type)
    assert response.status_code == 422
    assert "too little readable text" in response.json()["detail"]
    assert "410" not in response.text


@pytest.mark.anyio
@pytest.mark.parametrize("file_type", ["pdf", "docx", "png"])
async def test_a_file_that_cannot_be_opened_is_a_422_not_a_crash(client, vision, file_type):
    vision("unused")
    response = await upload(client, b"%PDF-1.4 not really a document", file_type)
    assert response.status_code == 422


@pytest.mark.anyio
async def test_text_that_can_be_read_is_kept_when_one_page_cannot(client, vision):
    provider = vision(RETIRED)
    response = await upload(client, pdf(SENTENCE, "", ""), "pdf")
    assert response.status_code == 200
    text = response.json()["extractedText"]
    assert "payment service" in text
    assert "Page 2" in text and "could not be read" in text, "a reviewer is told that something is missing"
    assert len(provider.calls) == 1, "one failure is enough: the other pages do not wait for it again"


@pytest.mark.anyio
async def test_an_empty_reply_from_the_model_is_not_text(client, vision):
    vision("  ")
    assert (await upload(client, png(), "png")).status_code == 422


@pytest.mark.anyio
async def test_a_model_that_answers_reads_the_picture(client, vision, monkeypatch):
    monkeypatch.setenv("NIM_VISION_MODEL", "vendor/some-vision-model")
    provider = vision(SENTENCE)
    response = await upload(client, png(), "png")
    assert response.status_code == 200
    assert response.json()["extractedText"] == SENTENCE
    assert provider.calls[0]["model"] == "vendor/some-vision-model"
    assert 0 < provider.options["timeout"] <= 30, "a hung model may not hold the student for minutes"


@pytest.mark.parametrize("value", [None, "", "  "])
def test_the_vision_model_has_a_default_that_is_not_the_retired_one(monkeypatch, value):
    if value is None:
        monkeypatch.delenv("NIM_VISION_MODEL", raising=False)
    else:
        monkeypatch.setenv("NIM_VISION_MODEL", value)
    assert sand_flea.vision_model() == sand_flea.DEFAULT_VISION_MODEL
    assert sand_flea.DEFAULT_VISION_MODEL != "meta/llama-3.2-11b-vision-instruct"


def test_tesseract_comes_from_the_path_unless_the_environment_names_it(monkeypatch):
    monkeypatch.setenv("TESSERACT_CMD", "/opt/ocr/tesseract")
    assert sand_flea.tesseract_command() == "/opt/ocr/tesseract"
    for value in (None, "", "  "):
        monkeypatch.delenv("TESSERACT_CMD", raising=False)
        if value is not None:
            monkeypatch.setenv("TESSERACT_CMD", value)
        assert sand_flea.tesseract_command() == "tesseract"
    source = Path(sand_flea.__file__).read_text(encoding="utf-8")
    assert "Program Files" not in source and "tesseract.exe" not in source


@pytest.mark.skipif(shutil.which(sand_flea.pytesseract.pytesseract.tesseract_cmd) is None, reason="Tesseract is not installed here")
def test_the_installed_tesseract_reads_a_picture():
    fixture = Path(__file__).resolve().parents[2] / "scripts" / "fixtures" / "test-ocr-text.png"
    assert sand_flea.is_sufficient(sand_flea.run_tesseract(Image.open(fixture)), min_words=3)


def test_what_a_student_wrote_is_not_logged(monkeypatch, capsys):
    monkeypatch.setattr(sand_flea.pytesseract, "image_to_string", lambda img: "Asha Rao wrote this answer")
    assert sand_flea.run_tesseract(Image.new("RGB", (4, 4))) == "Asha Rao wrote this answer"
    assert "Asha" not in capsys.readouterr().out


def test_pdfs_are_opened_one_at_a_time_but_nobody_waits_for_anothers_pictures(monkeypatch):
    # PyMuPDF is not safe on two threads; the vision model is slow.
    held = {}
    open_pdf = sand_flea.fitz.open
    monkeypatch.setattr(sand_flea.fitz, "open", lambda **file: held.update(open=sand_flea._PDF_LOCK.locked()) or open_pdf(**file))
    monkeypatch.setattr(sand_flea, "run_tesseract", lambda img: held.update(ocr=sand_flea._PDF_LOCK.locked()) or "")
    monkeypatch.setattr(sand_flea, "vision_describe", lambda *args: held.update(vision=sand_flea._PDF_LOCK.locked()) or SENTENCE)
    assert SENTENCE in sand_flea.extract_document(pdf(""), "pdf")
    assert held == {"open": True, "ocr": False, "vision": False}


@pytest.mark.anyio
async def test_a_long_scan_stops_asking_the_model_before_the_app_gives_up(client, vision, monkeypatch):
    now = [0.0]
    provider = vision(SENTENCE)
    answer = provider.create
    monkeypatch.setattr(sand_flea.time, "monotonic", lambda: now[0])
    provider.create = lambda **request: now.__setitem__(0, now[0] + 25) or answer(**request)
    response = await upload(client, pdf(*[""] * 12), "pdf")
    assert response.status_code == 200, "what was read in time is kept"
    assert now[0] < 120, "the app waits 120 seconds"
    assert response.json()["extractedText"].count(SENTENCE) == len(provider.calls) >= 3
    assert provider.options["timeout"] <= 30


@pytest.mark.anyio
async def test_reading_a_file_does_not_stop_the_rest_of_the_service(client, monkeypatch):
    import main

    threads = []
    monkeypatch.setattr(main, "extract_document", lambda *args: threads.append(threading.current_thread()) or SENTENCE)
    assert (await upload(client, png(), "png")).status_code == 200
    assert threads[0] is not threading.current_thread(), "a slow file would hold up every student's SQL grade"
