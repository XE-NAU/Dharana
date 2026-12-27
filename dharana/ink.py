import threading
import time

from .store import Invalid

UNAVAILABLE = "Handwriting cannot be read on this computer"
lock = threading.Lock()
reader = None


def lines_of(words):
    """Joins words (text, x, y, height) into lines of text, top to bottom and left to right."""
    lines = []
    for word in sorted(words, key=lambda word: word[2]):
        middle = word[2] + word[3] / 2
        for line in lines:
            if line["top"] <= middle <= line["bottom"]:
                line["words"].append(word)
                line["bottom"] = max(line["bottom"], word[2] + word[3])
                break
        else:
            lines.append({"top": word[2], "bottom": word[2] + word[3], "words": [word]})
    return "\n".join(" ".join(word[0] for word in sorted(line["words"], key=lambda word: word[1])) for line in lines)


def read_handwriting(strokes):
    """Turns pen strokes (flat x, y lists) into text with the reader built into Windows."""
    global reader
    strokes = [stroke for stroke in strokes if len(stroke) >= 2]
    if not strokes:
        return ""
    try:
        from winrt.windows.foundation import Point
        from winrt.windows.ui.input.inking import (
            InkRecognitionTarget,
            InkRecognizerContainer,
            InkStrokeBuilder,
            InkStrokeContainer,
        )
    except ImportError:
        raise Invalid(UNAVAILABLE)

    with lock:
        try:
            # The reader is kept for the life of the app: Windows abandons a reading if its reader is released.
            if reader is None:
                reader = InkRecognizerContainer()
            builder = InkStrokeBuilder()
            ink = InkStrokeContainer()
            for stroke in strokes:
                points = [Point(float(stroke[i]), float(stroke[i + 1])) for i in range(0, len(stroke) - 1, 2)]
                if len(points) == 1:
                    points.append(Point(points[0].x + 0.5, points[0].y))
                ink.add_stroke(builder.create_stroke(points))
            reading = reader.recognize_async(ink, InkRecognitionTarget.ALL)
            deadline = time.monotonic() + 10
            while int(reading.status) == 0 and time.monotonic() < deadline:
                time.sleep(0.01)
            if int(reading.status) != 1:
                raise Invalid("The handwriting could not be read")
            words = []
            for result in reading.get_results():
                box = result.bounding_rect
                choices = list(result.get_text_candidates())
                if choices:
                    words.append((choices[0], box.x, box.y, box.height))
        except OSError:
            raise Invalid(UNAVAILABLE)
    return lines_of(words)
