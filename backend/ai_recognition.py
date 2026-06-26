"""Gemini 3 Flash vision recognition for factory components."""
import base64
import json
import logging
import os
import re
from typing import List

from emergentintegrations.llm.chat import LlmChat, UserMessage, ImageContent

logger = logging.getLogger(__name__)


def _build_catalog(components: List[dict]) -> str:
    lines = []
    for c in components:
        lines.append(
            f"- code={c['code']} | name={c['name']} | category={c.get('category','')} | desc={c.get('description','')}"
        )
    return "\n".join(lines)


SYSTEM_PROMPT = """You are an expert factory inspection AI that identifies metal/hardware components from photos.
You will be given the photo and a catalog of available components. Match the photo to the most likely components.

You MUST respond ONLY with valid JSON in this exact shape:
{
  "matches": [
    {"component_code": "<code from catalog>", "confidence": 0.0-1.0, "reason": "<short reason>"}
  ]
}

Rules:
- Return up to 5 matches, sorted by confidence descending.
- Use ONLY component codes that exist in the catalog.
- Confidence is a float between 0.0 and 1.0.
- If you're highly confident in one match, still include 2-3 alternates with lower confidence so the human checker has options.
- If the photo is unclear or doesn't match anything, return matches with low confidences (<0.4).
"""


async def recognize_component(
    image_bytes: bytes,
    components: List[dict],
    mime_type: str = "image/jpeg",
) -> dict:
    """Send image to Gemini and parse matches against catalog."""
    if not components:
        return {"matches": []}

    api_key = os.environ.get("EMERGENT_LLM_KEY")
    if not api_key:
        return {"matches": [], "error": "EMERGENT_LLM_KEY missing"}

    catalog = _build_catalog(components)
    image_b64 = base64.b64encode(image_bytes).decode("utf-8")

    chat = LlmChat(
        api_key=api_key,
        session_id=f"recog-{os.urandom(4).hex()}",
        system_message=SYSTEM_PROMPT,
    ).with_model("gemini", "gemini-3-flash-preview")

    user_msg = UserMessage(
        text=(
            f"COMPONENT CATALOG:\n{catalog}\n\n"
            "Analyze the attached photo and return JSON matches (up to 5). "
            "Only use component codes from the catalog above."
        ),
        file_contents=[ImageContent(image_base64=image_b64)],
    )

    try:
        response = await chat.send_message(user_msg)
        text = response if isinstance(response, str) else str(response)
    except Exception as e:
        logger.exception("AI recognition failed")
        return {"matches": [], "error": str(e)}

    # Extract JSON from response
    parsed = _extract_json(text)
    if not parsed or "matches" not in parsed:
        return {"matches": [], "raw": text[:500]}

    # Validate matches against catalog codes
    valid_codes = {c["code"] for c in components}
    cleaned = []
    for m in parsed.get("matches", []):
        code = m.get("component_code")
        if code in valid_codes:
            try:
                conf = float(m.get("confidence", 0.0))
            except (TypeError, ValueError):
                conf = 0.0
            cleaned.append({
                "component_code": code,
                "confidence": max(0.0, min(1.0, conf)),
                "reason": m.get("reason", ""),
            })
    cleaned.sort(key=lambda x: x["confidence"], reverse=True)
    return {"matches": cleaned[:5]}


def _extract_json(text: str) -> dict | None:
    if not text:
        return None
    # try direct
    try:
        return json.loads(text)
    except Exception:
        pass
    # try code-fenced
    m = re.search(r"```(?:json)?\s*(\{.*?\})\s*```", text, re.DOTALL)
    if m:
        try:
            return json.loads(m.group(1))
        except Exception:
            pass
    # try first balanced object
    m = re.search(r"\{.*\}", text, re.DOTALL)
    if m:
        try:
            return json.loads(m.group(0))
        except Exception:
            return None
    return None
