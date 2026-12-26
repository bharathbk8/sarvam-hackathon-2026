"""Turn a short voice recording into text with Sarvam's Saaras v4 model.

Usage: python transcribe.py clip.m4a [--language hi-IN]
"""

import argparse
import os
import sys
from pathlib import Path

from dotenv import load_dotenv
from sarvamai import SarvamAI
from sarvamai.core.api_error import ApiError


def transcribe(client: SarvamAI, clip: Path, language: str = "unknown") -> tuple[str, str | None]:
    """Return the spoken text and the language of the clip."""
    with clip.open("rb") as audio:
        result = client.speech_to_text.transcribe(
            file=(clip.name, audio),
            model="saaras:v4",
            mode="transcribe",
            language_code=language,
        )
    return result.transcript, result.language_code


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Turn a voice clip (30 seconds or less) into text.")
    parser.add_argument("clip", type=Path, help="audio file, such as clip.m4a or clip.wav")
    parser.add_argument("--language", default="unknown", help="such as ta-IN; found automatically if left out")
    args = parser.parse_args(argv)

    if not args.clip.is_file():
        print(f"File not found: {args.clip}", file=sys.stderr)
        return 1

    load_dotenv(Path(__file__).with_name(".env"))
    key = os.getenv("SARVAM_API_KEY")
    if not key:
        print("SARVAM_API_KEY is missing. See the setup steps in README.md.", file=sys.stderr)
        return 1

    try:
        text, language = transcribe(SarvamAI(api_subscription_key=key), args.clip, args.language)
    except ApiError as error:
        print(f"Sarvam could not process the clip (error {error.status_code}): {error.body}", file=sys.stderr)
        return 1

    print(f"Language: {language or args.language}")
    print(f"Text: {text or '(no speech heard)'}")
    return 0


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    sys.exit(main())
