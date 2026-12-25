import base64
import io
import os
import re
import threading
import time
from typing import List, Optional, Tuple

import fitz  # PyMuPDF
import pytesseract
from PIL import Image
from pptx import Presentation
from docx import Document as DocxDocument
from openai import OpenAI

from agents import NVIDIA_MODEL, llm_config  # reuse the same NVIDIA config as Seashell/Shellfish

# The provider retires models: the previous one answers 410 since 2026-11-05.
# NIM_VISION_MODEL replaces this one without a code change.
DEFAULT_VISION_MODEL = NVIDIA_MODEL
# A student is waiting for this answer, and one slow picture must not hold them for minutes.
VISION_TIMEOUT_SECONDS = 30
# All the pictures of one document together. The app gives up on the file after 120 seconds.
VISION_BUDGET_SECONDS = 80


def tesseract_command() -> str:
    """TESSERACT_CMD when Tesseract is not on the PATH, as it is in the image."""
    return (os.environ.get("TESSERACT_CMD") or "").strip() or "tesseract"


pytesseract.pytesseract.tesseract_cmd = tesseract_command()


def vision_model() -> str:
    return (os.environ.get("NIM_VISION_MODEL") or "").strip() or DEFAULT_VISION_MODEL


class UnreadableDocumentError(ValueError):
    """The file holds too little text to review, or cannot be opened. The message is for the student."""

    def __init__(self):
        super().__init__(
            "This file has too little readable text to review. Upload a file with selectable text, "
            "or type your answer instead."
        )

_vision_client = OpenAI(
    api_key=llm_config["config_list"][0]["api_key"],
    base_url=llm_config["config_list"][0]["base_url"],
)


def is_sufficient(text: str, min_words: int = 15) -> bool:
    """Heuristic: does this text look like real, meaningful content?"""
    if not text:
        return False
    words = re.findall(r"\w+", text)
    return len(words) >= min_words


def image_to_base64(img: Image.Image) -> str:
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return base64.b64encode(buf.getvalue()).decode("utf-8")


def vision_describe(img: Image.Image, context_hint: str = "", timeout: float = VISION_TIMEOUT_SECONDS) -> str:
    """Escalate to the vision model — used for diagrams/flowcharts/architecture drawings."""
    print("[Sand Flea] Escalating to VISION MODEL...", flush=True)
    b64 = image_to_base64(img)
    prompt = (
        "Describe this image in detail, focused on any technical content: "
        "if it's a flowchart, explain the steps and logic flow; if it's a system "
        "architecture diagram, explain the components and how they connect; "
        "if it's a chart/graph, explain what it shows. Be specific and thorough."
        + (f" Context: {context_hint}" if context_hint else "")
    )
    response = _vision_client.with_options(timeout=timeout, max_retries=0).chat.completions.create(
        model=vision_model(),
        messages=[
            {
                "role": "user",
                "content": [
                    {"type": "text", "text": prompt},
                    {"type": "image_url", "image_url": {"url": f"data:image/png;base64,{b64}"}},
                ],
            }
        ],
        max_tokens=512,
        # A reasoning model would spend those tokens before it wrote anything.
        extra_body={"chat_template_kwargs": {"enable_thinking": False}},
    )
    return response.choices[0].message.content


class PictureReader:
    """
    Describes the pictures of one document, or returns None for one it cannot read.

    After the model fails once, or the time for the document is used up, it is
    not asked again. What was read until then is kept.
    """

    def __init__(self):
        self.model_failed = False
        self.deadline = time.monotonic() + VISION_BUDGET_SECONDS

    def describe(self, img: Image.Image, context_hint: str = "") -> Optional[str]:
        time_left = self.deadline - time.monotonic()
        if self.model_failed or time_left <= 0:
            return None
        try:
            return (vision_describe(img, context_hint, min(VISION_TIMEOUT_SECONDS, time_left)) or "").strip() or None
        except Exception as e:
            self.model_failed = True
            print(f"[Sand Flea] The vision model {vision_model()} is unavailable: {type(e).__name__}", flush=True)
            return None


# What this module writes around the student's words. It is not their text.
_LABELS = re.compile(r"\[(?:Page|Slide) \d+[^\]\n]*\]:?|\[Embedded images\]:|\(no text\)|\(could not be read\)")
NOT_READ = "(could not be read)"


def run_tesseract(img: Image.Image) -> str:
    print("[Sand Flea] Running TESSERACT OCR...", flush=True)
    try:
        text = pytesseract.image_to_string(img).strip()
        print(f"[Sand Flea] Tesseract read {len(text)} characters.", flush=True)
        return text
    except Exception as e:
        print(f"[Sand Flea] Tesseract failed: {e}", flush=True)
        return ""


def extract_from_image_bytes(file_bytes: bytes) -> str:
    img = Image.open(io.BytesIO(file_bytes))
    ocr_text = run_tesseract(img)
    if is_sufficient(ocr_text):
        return ocr_text
    # OCR found little/nothing meaningful — likely a diagram/flowchart, escalate to vision
    return PictureReader().describe(img) or ocr_text


# PyMuPDF must not run on two threads at once, and requests are read in threads.
_PDF_LOCK = threading.Lock()


def _read_page(doc, page_num: int) -> Tuple[str, Optional[bytes]]:
    """A page's text and, when that is not enough, a picture of the page. The caller holds the lock."""
    page = doc[page_num]
    page_text = page.get_text().strip()
    return page_text, None if is_sufficient(page_text) else page.get_pixmap(dpi=150).tobytes("png")


def extract_from_pdf_bytes(file_bytes: bytes) -> str:
    # The lock is let go between pages, so nobody waits for another student's OCR or vision model.
    with _PDF_LOCK:
        doc = fitz.open(stream=file_bytes, filetype="pdf")
        page_count = doc.page_count
    pictures = PictureReader()
    results = []

    for page_num in range(page_count):
        with _PDF_LOCK:
            page_text, picture = _read_page(doc, page_num)
        if picture is None:
            results.append(page_text)
            continue

        # Insufficient text layer — try OCR on the rendered page, then vision
        img = Image.open(io.BytesIO(picture))

        ocr_text = run_tesseract(img)
        if is_sufficient(ocr_text):
            results.append(ocr_text)
        else:
            # Likely a diagram, flowchart, or scanned figure — escalate to vision
            description = pictures.describe(img, context_hint=f"Page {page_num + 1} of a document")
            # Without a description the few words on the page are still the student's.
            results.append(f"[Page {page_num + 1} - visual content]: {description or f'{NOT_READ} {page_text or ocr_text}'.strip()}")

    with _PDF_LOCK:
        doc.close()
    return "\n\n".join(results)


def extract_from_pptx_bytes(file_bytes: bytes) -> str:
    prs = Presentation(io.BytesIO(file_bytes))
    pictures = PictureReader()
    results = []

    for slide_num, slide in enumerate(prs.slides):
        slide_text_parts = []
        embedded_images = []

        for shape in slide.shapes:
            if shape.has_text_frame and shape.text_frame.text.strip():
                slide_text_parts.append(shape.text_frame.text.strip())
            if shape.shape_type == 13:  # MSO_SHAPE_TYPE.PICTURE
                try:
                    image_bytes = shape.image.blob
                    embedded_images.append(Image.open(io.BytesIO(image_bytes)))
                except Exception as e:
                    print(f"[Sand Flea] Failed to extract image from slide {slide_num + 1}: {e}", flush=True)

        slide_text = "\n".join(slide_text_parts)
        results.append(f"[Slide {slide_num + 1} text]: {slide_text}" if slide_text else f"[Slide {slide_num + 1}]: (no text)")

        for img_idx, img in enumerate(embedded_images):
            description = pictures.describe(img, context_hint=f"Slide {slide_num + 1} of a presentation")
            results.append(f"[Slide {slide_num + 1}, image {img_idx + 1}]: {description or NOT_READ}")

    return "\n\n".join(results)


def extract_from_docx_bytes(file_bytes: bytes) -> str:
    doc = DocxDocument(io.BytesIO(file_bytes))
    paragraphs = [p.text.strip() for p in doc.paragraphs if p.text.strip()]
    text = "\n".join(paragraphs)

    # DOCX embedded images are harder to reliably map to context — extract them
    # generically and describe, appended after the main text.
    pictures = PictureReader()
    image_descriptions = []
    for rel in doc.part.rels.values():
        if "image" in rel.reltype:
            try:
                img = Image.open(io.BytesIO(rel.target_part.blob))
                image_descriptions.append(pictures.describe(img, context_hint="Embedded image in a document") or NOT_READ)
            except Exception as e:
                print(f"[Sand Flea] Failed to extract embedded DOCX image: {e}", flush=True)

    if image_descriptions:
        text += "\n\n[Embedded images]:\n" + "\n".join(image_descriptions)

    return text


def extract_document(file_bytes: bytes, file_type: str) -> str:
    """
    Main entry point — Sand Flea's routing logic.
    file_type: one of 'pdf', 'pptx', 'docx', 'png', 'jpg', 'jpeg'

    Raises UnreadableDocumentError when the file cannot be opened or holds too
    little text, so nobody is ever graded on an empty answer.
    """
    file_type = file_type.lower().lstrip(".")
    extractors = {
        "pdf": extract_from_pdf_bytes,
        "pptx": extract_from_pptx_bytes,
        "docx": extract_from_docx_bytes,
        "png": extract_from_image_bytes,
        "jpg": extract_from_image_bytes,
        "jpeg": extract_from_image_bytes,
    }
    if file_type not in extractors:
        raise ValueError(f"Unsupported file type: {file_type}")

    try:
        text = extractors[file_type](file_bytes)
    except Exception as e:
        # The vision model's failures never get here: what is left is a damaged or locked file.
        print(f"[Sand Flea] A {file_type} file could not be opened: {type(e).__name__}", flush=True)
        raise UnreadableDocumentError() from None
    if not is_sufficient(_LABELS.sub(" ", text)):
        raise UnreadableDocumentError()
    return text
