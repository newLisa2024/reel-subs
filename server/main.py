"""Сервер «контент на неделю из ролика».

Получает от страницы только текст ролика с отметками времени и возвращает
план нарезок, посты и слайды карусели. Видео сюда не попадает.

Тексты пишет ИИ: OpenAI или Claude, смотря какой ключ задан (см. provider_order).
"""
from __future__ import annotations

import asyncio
import hmac
import os
import secrets
import time
from collections import defaultdict, deque
from datetime import date
from typing import List, Literal

import anthropic
import openai
from fastapi import FastAPI, Header, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

MODEL = os.environ.get("KIT_MODEL", "claude-opus-5-6")          # модель Claude
EFFORT = os.environ.get("KIT_EFFORT", "medium")
OPENAI_MODEL = os.environ.get("KIT_OPENAI_MODEL", "gpt-6.2-sol")  # модель OpenAI
OPENAI_EFFORT = os.environ.get("KIT_OPENAI_EFFORT", "")           # пусто = как у модели по умолчанию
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
    # На каком языке писать тексты; пусто = на языке ролика.
    write_language: str = Field(default="", pattern=r"^[A-Za-zА-Яа-яЁё ]{0,30}$")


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
    first: int


class Plan(BaseModel):
    clips: List[Clip]
    clips_note: str
    telegram: str
    instagram: str
    threads: str
    slides: List[Slide]


SYSTEM = """Ты редактор коротких видео. Из одного ролика ты собираешь набор публикаций: нарезки, пост для Telegram, подпись для Instagram, короткий пост для Threads и карусель.

На входе текст ролика, разбитый на пронумерованные фразы с временем начала и конца в секундах. Текст получен распознаванием речи, в нём бывают ошибки в названиях и именах: исправляй очевидные (например, «Клод» в контексте ИИ это Claude), но не меняй смысл.

Главное правило: бери только то, что сказано в ролике. Не добавляй фактов, цифр, обещаний, советов и призывов, которых в нём нет. Если автор в ролике к чему-то призывает, этот призыв можно оставить. Пиши на языке ролика, если в запросе не назван другой язык. Пиши от лица автора и в его тоне.

Нарезки (clips)
- Нарезка это подряд идущие фразы с номера first по номер last включительно. Склеивать куски из разных мест нельзя.
- Каждая нарезка должна быть понятна без остального ролика: начинаться с фразы, которая сама цепляет или вводит тему, и заканчиваться законченной мыслью, а не на полуслове.
- Длина одной нарезки от 12 до 60 секунд. Нарезки могут слегка пересекаться, но не должны повторять друг друга больше чем наполовину.
- Нарезка не может занимать больше 80% ролика: это уже не нарезка, а тот же ролик. Если ролик короче 45 секунд, верни пустой список нарезок.
- Количество зависит от материала: сколько есть самостоятельных кусков, столько и делай, но не больше семи. В ролике короче минуты их обычно одна-три. Если самостоятельных кусков нет, верни пустой список.
- title: короткое название для человека, до 40 знаков. caption: подпись к этой нарезке для публикации, одно-два предложения. why: одно предложение, почему кусок самостоятельный.
- clips_note: одно-два простых предложения для автора о том, хватает ли ролика на неделю разных публикаций. Если ролик для этого короткий, скажи прямо.

Пост для Telegram (telegram)
- 500–1200 знаков. Первая строка цепляет. Дальше суть ролика по порядку, короткими абзацами. Списки оформляй строками, которые начинаются с «— ».
- Без разметки: никаких звёздочек, решёток и ссылок, которых не было в ролике.

Подпись для Instagram (instagram)
- 300–900 знаков, первая строка должна работать как заголовок. В конце отдельной строкой 4–7 хэштегов по теме ролика.

Пост для Threads (threads)
- Короткий, 150–450 знаков, строго не больше 500. Одна мысль ролика разговорным тоном, первая строка цепляет. Без хэштегов и без списков.

Карусель (slides)
- От 5 до 9 слайдов. Первый слайд обложка: обещание или главный факт ролика. Последний: вывод автора и его призыв, если он был.
- На каждом слайде одна мысль. kicker: рубрика над заголовком, 2–4 слова. title: заголовок до 60 знаков. accent: часть заголовка дословно, которую стоит выделить цветом, или пустая строка. text: пояснение до 160 знаков, можно пустую строку.
- Слайды одного ряда оформляй одинаково: если у одного пункта списка есть пояснение в text, оно должно быть у каждого пункта.
- first: номер фразы ролика, в которой звучит мысль этого слайда; по нему страница возьмёт кадр из видео. Для обложки и вывода номер фразы, где звучит главная мысль. Если подходящей фразы нет, -1.
- Если мысль это список шагов, каждый шаг в text с новой строки, начиная с «— ».

Оформление всех текстов
- Названия и имена из ролика пиши одинаково во всех текстах и с тем окончанием, с каким они звучат в ролике. Если в ролике везде Stotram, пиши везде «Стотрам», а не то «Стотрам», то «Стотра».
- Не используй эмодзи-цифры в рамке и значки-иконки вроде галочек, стрелок и указателей. Обычных эмодзи не больше трёх на пост и ни одного в карусели.
- Не используй длинное тире внутри предложений, кроме начала строк списка. Пиши простыми предложениями."""


def build_user(req: PlanRequest) -> str:
    lines = [f"Язык ролика: {req.language}. Длительность: {req.duration:.1f} с.", ""]
    if req.write_language.strip():
        lines += [f"Все тексты (названия и подписи нарезок, заметку автору, все посты, карусель) пиши на языке: {req.write_language.strip()}. "
                  "Делай это, даже если ролик на другом языке: переводи смысл, а названия и имена из ролика оставляй узнаваемыми.", ""]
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
        if length < 5 or length > 95 or length > req.duration * 0.8:
            continue
        good.append(c)
    plan.clips = good[:7]
    plan.slides = plan.slides[:10]
    for sl in plan.slides:
        if not (0 <= sl.first < n):
            sl.first = -1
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


def provider_order() -> list[str]:
    """Каким ИИ пользоваться и какой держать запасным.

    KIT_PROVIDER=openai или anthropic задаёт основной. Без него основной тот,
    чей ключ задан; если заданы оба, сначала OpenAI. Второй с ключом идёт запасным.
    """
    have = [p for p, env in (("openai", "OPENAI_API_KEY"), ("anthropic", "ANTHROPIC_API_KEY")) if os.environ.get(env, "").strip()]
    want = os.environ.get("KIT_PROVIDER", "").strip().lower()
    if want in have:
        have.remove(want)
        have.insert(0, want)
    return have


class PlanError(Exception):
    """Ошибка ИИ с текстом для человека. retry_other: стоит ли пробовать запасной ИИ."""

    def __init__(self, status: int, text: str, retry_other: bool = True) -> None:
        super().__init__(text)
        self.status, self.text, self.retry_other = status, text, retry_other


_clients: dict = {}


async def plan_with_anthropic(req: PlanRequest) -> Plan:
    if "anthropic" not in _clients:
        _clients["anthropic"] = anthropic.AsyncAnthropic()  # ключ из ANTHROPIC_API_KEY
    try:
        response = await _clients["anthropic"].beta.messages.parse(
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
    except anthropic.AuthenticationError:
        raise PlanError(502, "Сервер не смог войти в Claude: проверьте ключ ANTHROPIC_API_KEY.")
    except anthropic.PermissionDeniedError:
        raise PlanError(502, "Claude отказал в доступе с этого сервера. Возможно, регион сервера не подходит.")
    except anthropic.RateLimitError:
        raise PlanError(503, "Claude сейчас перегружен или на счёте кончились деньги. Попробуйте позже.")
    except anthropic.APIStatusError as e:
        raise PlanError(502, f"Claude ответил ошибкой {e.status_code}.")
    except anthropic.APIConnectionError:
        raise PlanError(502, "Сервер не смог связаться с Claude.")
    if response.stop_reason != "end_turn" or response.parsed_output is None:
        raise PlanError(502, f"Claude не дал готового ответа ({response.stop_reason}). Попробуйте ещё раз.", retry_other=False)
    return response.parsed_output


async def plan_with_openai(req: PlanRequest) -> Plan:
    if "openai" not in _clients:
        _clients["openai"] = openai.AsyncOpenAI()  # ключ из OPENAI_API_KEY
    extra = {"reasoning": {"effort": OPENAI_EFFORT}} if OPENAI_EFFORT else {}
    try:
        response = await _clients["openai"].responses.parse(
            model=OPENAI_MODEL,
            input=[{"role": "system", "content": SYSTEM}, {"role": "user", "content": build_user(req)}],
            text_format=Plan,
            max_output_tokens=16000,
            **extra,
        )
    except openai.AuthenticationError:
        raise PlanError(502, "Сервер не смог войти в OpenAI: проверьте ключ OPENAI_API_KEY.")
    except openai.PermissionDeniedError:
        raise PlanError(502, "OpenAI отказал в доступе с этого сервера. Возможно, регион сервера не подходит.")
    except openai.RateLimitError:
        raise PlanError(503, "OpenAI сейчас перегружен или на счёте кончились деньги. Попробуйте позже.")
    except openai.APIStatusError as e:
        raise PlanError(502, f"OpenAI ответил ошибкой {e.status_code}.")
    except openai.APIConnectionError:
        raise PlanError(502, "Сервер не смог связаться с OpenAI.")
    if response.status != "completed" or response.output_parsed is None:
        raise PlanError(502, f"OpenAI не дал готового ответа ({response.status}). Попробуйте ещё раз.", retry_other=False)
    return response.output_parsed


PROVIDERS = {"openai": plan_with_openai, "anthropic": plan_with_anthropic}


async def make_plan(req: PlanRequest) -> Plan:
    order = provider_order()
    if not order:
        raise PlanError(503, "На сервере не задан ключ ИИ (OPENAI_API_KEY или ANTHROPIC_API_KEY).", retry_other=False)
    first_error: PlanError | None = None
    for name in order:
        try:
            return await PROVIDERS[name](req)
        except PlanError as e:
            first_error = first_error or e
            if not e.retry_other:
                break
    raise first_error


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


async def run_plan(req: PlanRequest) -> dict:
    """Один набор: место в дневном лимите, запрос к ИИ, чистка ответа."""
    if sum(len(s.text) for s in req.segments) > MAX_CHARS:
        raise HTTPException(413, "Ролик слишком длинный для одного набора.")
    guard.take()
    try:
        result = await make_plan(req)
    except PlanError as e:
        guard.give_back()
        raise HTTPException(e.status, e.text)
    except Exception as e:  # например, ответ не сошёлся со схемой
        guard.give_back()
        raise HTTPException(502, f"ИИ не дал готового ответа ({type(e).__name__}). Попробуйте ещё раз.")
    return clean_plan(result, req).model_dump()


@app.post("/api/plan")
async def plan(req: PlanRequest, request: Request, x_access_key: str | None = Header(default=None)) -> dict:
    guard.check_key(ip_of(request), x_access_key)
    return await run_plan(req)


# Набор в два шага: «начать» отвечает сразу, готовый ответ страница забирает отдельно.
# Так долгий ответ ИИ не обрывается по времени где-то между браузером и сервером.
JOB_TTL = 900
JOB_MAX = 40
jobs: dict[str, dict] = {}


async def work(job: dict, req: PlanRequest) -> None:
    try:
        job["plan"] = await run_plan(req)
        job["status"] = "done"
    except HTTPException as e:
        job.update(status="error", code=e.status_code, detail=str(e.detail))
    except Exception as e:
        job.update(status="error", code=500, detail=f"Сбой на сервере ({type(e).__name__}). Попробуйте ещё раз.")


@app.post("/api/plan/start")
async def plan_start(req: PlanRequest, request: Request, x_access_key: str | None = Header(default=None)) -> dict:
    guard.check_key(ip_of(request), x_access_key)
    now = time.time()
    for k in [k for k, j in jobs.items() if now - j["t"] > JOB_TTL]:
        jobs.pop(k, None)
    if len(jobs) >= JOB_MAX:
        raise HTTPException(429, "Сервер занят. Попробуйте через несколько минут.")
    job_id = secrets.token_urlsafe(16)
    job = {"t": now, "status": "working"}
    jobs[job_id] = job
    job["task"] = asyncio.create_task(work(job, req))
    return {"id": job_id}


@app.get("/api/plan/result/{job_id}")
async def plan_result(job_id: str, request: Request, x_access_key: str | None = Header(default=None)) -> dict:
    guard.check_key(ip_of(request), x_access_key)
    job = jobs.get(job_id)
    if job is None:
        raise HTTPException(404, "Набор не найден: сервер за это время перезапустился. Нажмите «Сделать набор» ещё раз.")
    return {k: v for k, v in job.items() if k in ("status", "plan", "code", "detail")}
