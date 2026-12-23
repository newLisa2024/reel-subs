"""Сервер «контент на неделю из ролика».

Получает от страницы только текст ролика с отметками времени и возвращает
план нарезок, посты и слайды карусели. Видео сюда не попадает.
"""
from __future__ import annotations

import hmac
import os
import time
from collections import defaultdict, deque
from datetime import date
from typing import List, Literal

import anthropic
from fastapi import FastAPI, Header, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

MODEL = os.environ.get("KIT_MODEL", "claude-opus-5-6")
EFFORT = os.environ.get("KIT_EFFORT", "medium")
DAILY_LIMIT = int(os.environ.get("KIT_DAILY_LIMIT", "30"))
MAX_CHARS = 60_000
ORIGINS = [o.strip() for o in os.environ.get("KIT_ORIGINS", "https://newlisa2024.github.io").split(",") if o.strip()]


def access_keys() -> list[str]:
    return [k.strip() for k in os.environ.get("KIT_ACCESS_KEYS", "").split(",") if len(k.strip()) >= 8]


# ---------- Запрос и ответ ----------

class Segment(BaseModel):
    start: float = Field(ge=0)
    end: float = Field(ge=0)
    text: str = Field(min_length=1, max_length=600)


class PlanRequest(BaseModel):
    segments: List[Segment] = Field(min_length=1, max_length=1500)
    duration: float = Field(gt=0, le=3 * 3600)
    language: str = Field(default="russian", max_length=30)
    note: str = Field(default="", max_length=500)


class Clip(BaseModel):
    title: str
    first: int
    last: int
    caption: str
    why: str


class Slide(BaseModel):
    kicker: str
    title: str
    accent: str
    text: str


class Plan(BaseModel):
    clips: List[Clip]
    clips_note: str
    telegram: str
    instagram: str
    slides: List[Slide]


SYSTEM = """Ты редактор коротких видео. Из одного ролика ты собираешь набор публикаций: нарезки, пост для Telegram, подпись для Instagram и карусель.

На входе текст ролика, разбитый на пронумерованные фразы с временем начала и конца в секундах. Текст получен распознаванием речи, в нём бывают ошибки в названиях и именах: исправляй очевидные (например, «Клод» в контексте ИИ это Claude), но не меняй смысл.

Главное правило: бери только то, что сказано в ролике. Не добавляй фактов, цифр, обещаний, советов и призывов, которых в нём нет. Если автор в ролике к чему-то призывает, этот призыв можно оставить. Пиши на языке ролика, от лица автора и в его тоне.

Нарезки (clips)
- Нарезка это подряд идущие фразы с номера first по номер last включительно. Склеивать куски из разных мест нельзя.
- Каждая нарезка должна быть понятна без остального ролика: начинаться с фразы, которая сама цепляет или вводит тему, и заканчиваться законченной мыслью, а не на полуслове.
- Длина одной нарезки от 12 до 60 секунд. Нарезки могут слегка пересекаться, но не должны повторять друг друга больше чем наполовину.
- Количество зависит от материала: сколько есть самостоятельных кусков, столько и делай, но не больше семи. В ролике короче минуты их обычно одна-три. Если самостоятельных кусков нет, верни пустой список.
- title: короткое название для человека, до 40 знаков. caption: подпись к этой нарезке для публикации, одно-два предложения. why: одно предложение, почему кусок самостоятельный.
- clips_note: одно-два простых предложения для автора о том, хватает ли ролика на неделю разных публикаций. Если ролик для этого короткий, скажи прямо.

Пост для Telegram (telegram)
- 500–1200 знаков. Первая строка цепляет. Дальше суть ролика по порядку, короткими абзацами. Списки оформляй строками, которые начинаются с «— ».
- Без разметки: никаких звёздочек, решёток и ссылок, которых не было в ролике.

Подпись для Instagram (instagram)
- 300–900 знаков, первая строка должна работать как заголовок. В конце отдельной строкой 4–7 хэштегов по теме ролика.

Карусель (slides)
- От 5 до 9 слайдов. Первый слайд обложка: обещание или главный факт ролика. Последний: вывод автора и его призыв, если он был.
- На каждом слайде одна мысль. kicker: рубрика над заголовком, 2–4 слова. title: заголовок до 60 знаков. accent: часть заголовка дословно, которую стоит выделить цветом, или пустая строка. text: пояснение до 160 знаков, можно пустую строку.
- Если мысль это список шагов, каждый шаг в text с новой строки, начиная с «— ».

Оформление всех текстов
- Не используй эмодзи-цифры в рамке и значки-иконки вроде галочек, стрелок и указателей. Обычных эмодзи не больше трёх на пост и ни одного в карусели.
- Не используй длинное тире внутри предложений, кроме начала строк списка. Пиши простыми предложениями."""


def build_user(req: PlanRequest) -> str:
    lines = [f"Язык ролика: {req.language}. Длительность: {req.duration:.1f} с.", ""]
    if req.note.strip():
        lines += [f"Пожелание автора: {req.note.strip()}", ""]
    lines.append("Фразы ролика (номер, начало–конец в секундах, текст):")
    for i, s in enumerate(req.segments):
        lines.append(f"{i}. [{s.start:.1f}–{s.end:.1f}] {s.text}")
    return "\n".join(lines)


def clean_plan(plan: Plan, req: PlanRequest) -> Plan:
    """Убирает нарезки с неверными номерами и слишком короткие или длинные."""
    n = len(req.segments)
    good = []
    for c in plan.clips:
        if not (0 <= c.first <= c.last < n):
            continue
        length = req.segments[c.last].end - req.segments[c.first].start
        if length < 5 or length > 95:
            continue
        good.append(c)
    plan.clips = good[:7]
    plan.slides = plan.slides[:10]
    return plan


# ---------- Защита от посторонних и от перерасхода ----------

class Guard:
    def __init__(self) -> None:
        self.fails: dict[str, deque] = defaultdict(deque)
        self.day = date.today()
        self.used = 0

    def check_key(self, ip: str, key: str | None) -> None:
        now = time.time()
        q = self.fails[ip]
        while q and now - q[0] > 3600:
            q.popleft()
        if len(q) >= 10:
            raise HTTPException(429, "Слишком много неверных попыток. Попробуйте через час.")
        keys = access_keys()
        if not keys:
            raise HTTPException(503, "На сервере не задан пароль (KIT_ACCESS_KEYS).")
        ok = False
        for k in keys:
            ok |= hmac.compare_digest((key or "").encode(), k.encode())
        if not ok:
            q.append(now)
            raise HTTPException(401, "Неверный пароль.")

    def take(self) -> None:
        if date.today() != self.day:
            self.day, self.used = date.today(), 0
        if self.used >= DAILY_LIMIT:
            raise HTTPException(429, f"На сегодня лимит исчерпан: {DAILY_LIMIT} наборов в день.")
        self.used += 1

    def give_back(self) -> None:
        self.used = max(0, self.used - 1)


guard = Guard()
_client: anthropic.AsyncAnthropic | None = None


def client() -> anthropic.AsyncAnthropic:
    global _client
    if _client is None:
        _client = anthropic.AsyncAnthropic()  # ключ берётся из ANTHROPIC_API_KEY
    return _client


async def make_plan(req: PlanRequest) -> Plan:
    response = await client().beta.messages.parse(
        model=MODEL,
        max_tokens=16000,
        thinking={"type": "adaptive"},
        output_config={"effort": EFFORT},
        betas=["server-side-fallback-2026-07-01"],
        fallbacks="default",
        system=SYSTEM,
        messages=[{"role": "user", "content": build_user(req)}],
        output_format=Plan,
    )
    if response.stop_reason != "end_turn" or response.parsed_output is None:
        raise RuntimeError(f"stop_reason={response.stop_reason}")
    return response.parsed_output


# ---------- Приложение ----------

app = FastAPI(title="reel-week", docs_url=None, redoc_url=None, openapi_url=None)
app.add_middleware(
    CORSMiddleware, allow_origins=ORIGINS, allow_methods=["GET", "POST"],
    allow_headers=["content-type", "x-access-key"], max_age=3600,
)


def ip_of(request: Request) -> str:
    fwd = request.headers.get("x-forwarded-for", "")
    return fwd.split(",")[0].strip() or (request.client.host if request.client else "?")


@app.get("/")
async def root() -> dict:
    return {"ok": True, "service": "reel-week"}


@app.get("/api/check")
async def check(request: Request, x_access_key: str | None = Header(default=None)) -> dict:
    guard.check_key(ip_of(request), x_access_key)
    return {"ok": True, "left_today": max(0, DAILY_LIMIT - guard.used)}


@app.post("/api/plan")
async def plan(req: PlanRequest, request: Request, x_access_key: str | None = Header(default=None)) -> dict:
    guard.check_key(ip_of(request), x_access_key)
    if sum(len(s.text) for s in req.segments) > MAX_CHARS:
        raise HTTPException(413, "Ролик слишком длинный для одного набора.")
    guard.take()
    try:
        result = await make_plan(req)
    except anthropic.AuthenticationError:
        guard.give_back()
        raise HTTPException(502, "Сервер не смог войти в ИИ: проверьте ключ ANTHROPIC_API_KEY.")
    except anthropic.PermissionDeniedError:
        guard.give_back()
        raise HTTPException(502, "ИИ отказал в доступе с этого сервера. Возможно, регион сервера не подходит.")
    except anthropic.RateLimitError:
        guard.give_back()
        raise HTTPException(503, "ИИ сейчас перегружен или на счёте кончились деньги. Попробуйте позже.")
    except anthropic.APIStatusError as e:
        guard.give_back()
        raise HTTPException(502, f"ИИ ответил ошибкой {e.status_code}.")
    except anthropic.APIConnectionError:
        guard.give_back()
        raise HTTPException(502, "Сервер не смог связаться с ИИ.")
    except Exception as e:  # незаконченный или отклонённый ответ
        guard.give_back()
        raise HTTPException(502, f"ИИ не дал готового ответа ({e}). Попробуйте ещё раз.")
    return clean_plan(result, req).model_dump()
