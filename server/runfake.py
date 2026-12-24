"""Запуск сервера с подставным ИИ, только для проверки страницы."""
import os, uvicorn
os.environ.setdefault("KIT_ACCESS_KEYS", "test-password")
os.environ.setdefault("KIT_ORIGINS", "http://localhost:8000")
import main

async def fake(req):
    n = len(req.segments)
    return main.Plan(
        clips=[main.Clip(title="Сервисы перепродают", first=min(2, n-1), last=min(7, n-1), caption="Сервисы просят десятки долларов, а внутри обычные скрейперы.", why="Законченная мысль про наценку."),
               main.Clip(title="Как это работает", first=min(8, n-1), last=n-1, caption="Скилл в чат, и Claude сам подбирает ролики.", why="Инструкция от начала до вывода.")],
        clips_note="Ролик короткий, поэтому нарезок две.",
        telegram="Ролик набрал 2 миллиона просмотров.\n\n— берёшь скилл\n— закидываешь в чат", instagram="Подпись\n\n#рилс #claude", threads="Короткий текст для Threads.",
        slides=[main.Slide(kicker="Вирусные рилсы бесплатно", title="Как искать вирусные рилсы прямо из Claude или ChatGPT", accent="прямо из Claude или ChatGPT", text="", first=0),
                main.Slide(kicker="В чём подвох", title="Сервисы просят десятки долларов в месяц", accent="десятки долларов", text="Есть сервисы, которые находят залетевшие видео. И берут за это подписку.", first=min(2, n-1)),
                main.Slide(kicker="Как это работает", title="Четыре шага", accent="", text="— Берёшь скилл и закидываешь в чат.\n— Он сам подключает Apify и ставит плагин.\n— Говоришь, какие аккаунты смотреть.\n— Он подбирает вирусные ролики прямо из чата.", first=min(9, n-1)),
                main.Slide(kicker="Вывод простой", title="Не плати за подписку, пока не проверил, что можно сделать самому", accent="пока не проверил, что можно сделать самому", text="Скилл в шапке профиля.", first=n-1)])
main.make_plan = fake
uvicorn.run(main.app, host="127.0.0.1", port=8001, log_level="warning")
