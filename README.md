# Sarvam Year-End Hackathon

Our entry for the Sarvam Year-End Hackathon, December 25 to 29, 2026. Built by a team of two.

**Status:** Day 3. The first piece sends a short voice recording to Sarvam's Saaras v4 model and prints the text. It has now run against the live service with a computer-made English clip. Real voices and Indian languages are next.

## Set up

You need Python 3.10 or newer and a [Sarvam API key](https://docs.sarvam.ai).

```bash
python -m venv .venv
source .venv/bin/activate      # Windows: .venv\Scripts\activate
pip install -r requirements.txt
cp .env.example .env           # Windows: copy .env.example .env
```

Open `.env` and add your key after `SARVAM_API_KEY=`. Git ignores this file, so the key stays on your computer.

## Use it

```bash
python transcribe.py clip.m4a
```

Clips can be up to 30 seconds long. The clip is sent to Sarvam. Git ignores common audio files, so recordings are not committed by accident. The language is found automatically. To set it yourself, add `--language ta-IN`.

## Test it

```bash
python -m pytest
```

The tests use a stand-in for Sarvam, so they need no key and use no credits.
