"""Make the coach's spoken lines with Sarvam's Bulbul v4 Flash.

Usage: python -m tools.make_voice [--language ta-IN]
Only new or changed lines are made, so a second run costs nothing.
"""

import argparse
import base64
import json
import os
import sys
from pathlib import Path

from dotenv import load_dotenv
from sarvamai import SarvamAI

from server.budget import Budget
from server.understand import Charges

ROOT = Path(__file__).parent.parent
RUPEES_PER_CHARACTER = 2 / 1000
VOICES = {"ta-IN": "thenmozhi_ta_customer"}
PACE = 0.9


def make_voice(sarvam: SarvamAI, budget: Charges, lines: dict, language: str, out: Path) -> list[str]:
    folder = out / language
    folder.mkdir(parents=True, exist_ok=True)
    record = folder / "made.json"
    made_before = json.loads(record.read_text("utf-8")) if record.exists() else {}
    made = []
    for name, texts in lines.items():
        source = f"{VOICES[language]}|{PACE}|{texts[language]}"
        sound = folder / f"{name}.mp3"
        if sound.exists() and made_before.get(name) == source:
            continue
        budget.charge(len(texts[language]) * RUPEES_PER_CHARACTER)
        result = sarvam.text_to_speech.convert(
            text=texts[language],
            language_code=language,
            model="bulbul:v4-flash",
            speaker=VOICES[language],
            pace=PACE,
            output_audio_codec="mp3",
        )
        sound.write_bytes(base64.b64decode(result.audios[0]))
        made_before[name] = source
        record.write_text(json.dumps(made_before, ensure_ascii=False, indent=1), "utf-8")
        made.append(name)
    return made


def main() -> int:
    parser = argparse.ArgumentParser(description="Make the coach's spoken lines.")
    parser.add_argument("--language", default="ta-IN", choices=sorted(VOICES))
    language = parser.parse_args().language

    load_dotenv()
    lines = json.loads((ROOT / "shared" / "lines.json").read_text("utf-8"))
    budget = Budget(
        Path(os.getenv("SPEND_FILE", ROOT / "data" / "spend.json")),
        total=float(os.getenv("CREDIT_LIMIT_TOTAL", "100")),
        daily=float(os.getenv("CREDIT_LIMIT_DAILY", "25")),
    )
    sarvam = SarvamAI(api_subscription_key=os.environ["SARVAM_API_KEY"])
    made = make_voice(sarvam, budget, lines, language, ROOT / "web" / "public" / "voice")
    print(f"Made {len(made)} of {len(lines)} lines in {language}.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
