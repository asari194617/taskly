#!/usr/bin/env python3
"""Build Taskly academic term JSON from Nagaoka Kosen's two 2026 PDFs."""

import argparse
import calendar
import hashlib
import json
import re
import unicodedata
from collections import defaultdict
from dataclasses import dataclass
from datetime import date, timedelta
from pathlib import Path

import pdfplumber
from pdfplumber.utils import extract_text


ACADEMIC_YEAR = 2026
CALENDAR_URL = "https://www.nagaoka-ct.ac.jp/wp/wp-content/uploads/2026/03/nnct_2026-calendar.pdf"
UNDERGRAD_DEPARTMENTS = {
    "m": "機械工学科",
    "e": "電気電子システム工学科",
    "ec": "電子制御工学科",
    "s": "物質工学科",
    "c": "環境都市工学科",
}
ADVANCED_DEPARTMENTS = {
    "em": "電子機械システム工学専攻",
    "as": "物質工学専攻",
    "ac": "環境都市工学専攻",
}
FIRST_YEAR = tuple((f"year1-{number}", f"1年{number}組") for number in range(1, 6))
UNDERGRAD = tuple(
    (f"{department}{grade}", f"{name} {grade}年")
    for department, name in UNDERGRAD_DEPARTMENTS.items()
    for grade in range(2, 6)
)
ADVANCED = tuple(
    (f"{department}{grade}", f"{name} {grade}年")
    for department, name in ADVANCED_DEPARTMENTS.items()
    for grade in (1, 2)
)
SINGLE_BELLS = {
    1: ("08:40", "09:30"), 2: ("09:35", "10:25"),
    3: ("10:30", "11:20"), 4: ("11:25", "12:15"),
    5: ("12:50", "13:40"), 6: ("13:40", "14:30"),
    7: ("14:30", "15:20"),
}
PAIR_BELLS = {2: "10:10", 4: "12:00", 6: "14:20", 8: "16:00"}
ELECTIVE_GROUPS = {
    "選択Ⅰ": (("経済学", "瀧波", "420"), ("哲学", "鈴木（覚）", "440"), ("歴史学", "田中（聡）", "441")),
    "英語Ⅴ": (("英語ⅤA", "占部", "441"), ("英語ⅤC", "市村", "420"), ("英語ⅤD", "治田", "440")),
    "選択Ⅱ": (("独語Ⅱ", "大橋", "430"), ("中国語", "海娜", "420"), ("韓国語", "柳", "641"), ("英語特講", "エドワーズ", "CELLラボ")),
}
TERM_WINDOWS = (
    ("undergrad-first", "学科 前期", "2026-04-01", "2026-09-24"),
    ("undergrad-second", "学科 後期", "2026-09-25", "2027-03-31"),
    ("advanced-1", "専攻科 第1学期", "2026-04-01", "2026-06-08"),
    ("advanced-2", "専攻科 第2学期", "2026-06-09", "2026-09-24"),
    ("advanced-3", "専攻科 第3学期", "2026-09-25", "2026-11-26"),
    ("advanced-4", "専攻科 第4学期", "2026-11-27", "2027-03-31"),
)


@dataclass(frozen=True)
class Cell:
    cohort_id: str
    weekday: int
    first_period: int
    last_period: int
    title: str
    instructors: str
    room: str


def center_x(char):
    return (char["x0"] + char["x1"]) / 2


def center_y(char):
    return (char["top"] + char["bottom"]) / 2


def character_line(chars):
    return "".join(c["text"] for c in sorted(chars, key=center_x)).strip()


def digest(value):
    return hashlib.sha256(value.encode()).hexdigest()[:12]


def period_spans(centers, walls):
    """A PDF vertical edge separates periods unless the Excel cells were merged."""
    start = 0
    for index, (left, right) in enumerate(zip(centers, centers[1:])):
        # Tuesday and Friday have a wider boundary after period 4. Merged labs
        # can pass through that boundary, so check both sides for a visible edge.
        if any(min(abs(x - left - 20.6), abs(x - right + 20.6)) < 2 for x in walls):
            yield start, index
            start = index + 1
    yield start, len(centers) - 1


def read_timetable_grid(page, header_top, grid_top, cohorts, undergrad):
    header = sorted(
        (center_x(c), int(c["text"])) for c in page.chars
        if 250 < c["x0"] < 2200 and abs(c["top"] - header_top) < 1.5 and c["text"] in "123456789"
    )
    if [period for _, period in header] != list(range(1, 10)) * 5:
        raise ValueError(f"unexpected period grid on timetable page {page.page_number}")

    vertical = [edge for edge in page.edges if edge["orientation"] == "v" and edge["height"] > 6]
    for row, (cohort_id, _) in enumerate(cohorts):
        top = grid_top + row * 46.9625
        lines = [
            [c for c in page.chars if top + 15.65 * i - 0.05 < center_y(c) < top + 15.65 * (i + 1) - 0.05]
            for i in range(3)
        ]
        walls = [edge["x0"] for edge in vertical if edge["top"] + 1 < top + 7 < edge["bottom"] - 1]
        for weekday in range(1, 6):
            centers = [x for x, _ in header[(weekday - 1) * 9:weekday * 9]]
            spans = list(period_spans(centers, walls))
            if undergrad and weekday == 1:
                spans.insert(0, (-1, -1))  # SHR is in its own column before period 1.
            for start, end in spans:
                left = centers[start] - 20.6 if start >= 0 else centers[0] - 58
                right = centers[end] + 20.6 if end >= 0 else centers[0] - 20.6
                title, instructors, room = (
                    character_line(c for c in line if left < center_x(c) < right) for line in lines
                )
                if title and not set(title) <= set("-‐ー・‐.") and title != "空きコマ":
                    yield Cell(cohort_id, weekday, start + 1, end + 1, title, instructors, room)


def timetable_cells(path):
    with pdfplumber.open(path) as pdf:
        if len(pdf.pages) != 4:
            raise ValueError("the 2026 timetable must have four pages")
        for page in pdf.pages:
            number = page.page_number
            expected = "令和８年度 学科" if number <= 2 else "令和８年度 専攻科"
            if not page.extract_text().startswith(expected):
                raise ValueError(f"unexpected title on timetable page {number}")
            if number <= 2:
                first_year = read_timetable_grid(page, 280.1, 293.79, FIRST_YEAR, True)
                later_years = read_timetable_grid(page, 563.0, 577.378, UNDERGRAD, True)
                yield [*first_year, *later_years]
            else:
                yield list(read_timetable_grid(page, 619.9, 634.31, ADVANCED, False))
                yield list(read_timetable_grid(page, 973.7, 988.09, ADVANCED, False))


def course_name(title):
    name = re.sub(r"^[（(]学[）)]\s*", "", title)
    return name.replace("･", "・").replace("ＣＡＤ／ＣＡＥ", "CAD/CAE")


def instructors_from(label):
    return [name.strip(" ※") for name in re.split(r"[・･]", label) if name.strip(" ※")]


def cell_offerings(cell):
    name = course_name(cell.title)
    if name in ELECTIVE_GROUPS:
        for option, instructor, room in ELECTIVE_GROUPS[name]:
            yield option, instructor, room, True
        return
    separate = name in {
        "有機プロセス化学/生体触媒工学", "材料化学実験/応用生物化学実験",
        "ディベート技術学修/グローバルディベート", "防災計画＋景観工学",
    }
    if separate:
        names = re.split(r"[/＋]", name)
        instructor_parts = cell.instructors.split("/", 1)
        room_parts = cell.room.split("/", 1)
        for index, option in enumerate(names):
            yield option, instructor_parts[min(index, len(instructor_parts) - 1)], room_parts[min(index, len(room_parts) - 1)], False
        return
    yield name, cell.instructors, cell.room, name.startswith(("独語", "プログラム研究"))


def bell_times(cell, undergrad):
    first, last = cell.first_period, cell.last_period
    if first == last == 0:
        return "08:40", "08:50"
    if first not in SINGLE_BELLS or last > 8:
        return "", ""
    start = SINGLE_BELLS[first][0]
    end = PAIR_BELLS[last] if last in PAIR_BELLS and first < last else SINGLE_BELLS.get(last, ("", ""))[1]
    if not end:
        return "", ""
    if undergrad and cell.weekday == 1 and first == 1:
        start = "08:50"
        end = {1: "09:40", 2: "10:20"}.get(last, end)
    return start, end


def build_timetable(cells, undergrad):
    courses = {}
    lessons = []

    def add_course(cohort_id, name, instructor, elective):
        course_id = f"course-{cohort_id}-{digest(name)}"
        course = courses.setdefault(course_id, {"id": course_id, "name": name, "cohortIds": [cohort_id]})
        names = instructors_from(instructor)
        if names:
            course["instructors"] = list(dict.fromkeys([*course.get("instructors", []), *names]))
        if elective:
            course["elective"] = True
        return course_id

    for cell in cells:
        first, last = cell.first_period, cell.last_period
        period = "SHR" if first == 0 else str(first) if first == last else f"{first}–{last}"
        for name, instructor, room, elective in cell_offerings(cell):
            course_id = add_course(cell.cohort_id, name, instructor, elective)
            start, end = bell_times(cell, undergrad)
            lesson = {
                "id": f"{cell.cohort_id}-{cell.weekday}-{first}-{last}-{digest(name)}",
                "cohortId": cell.cohort_id, "courseId": course_id,
                "weekday": cell.weekday, "period": period, "startsAt": start, "endsAt": end,
            }
            if room:
                lesson["room"] = room.replace("･", "・")
            lessons.append(lesson)
    return list(courses.values()), lessons


DATE_RANGE = re.compile(r"\s*\((\d{1,2})/(\d{1,2})\s*～\s*(?:(\d{1,2})/)?(\d{1,2})\)")
MANUAL_EVENT_RANGES = {
    # Vertical arrows in the annual calendar indicate end dates omitted from text.
    ("2026-06-19", "夏の寮祭"): "2026-06-21",
    ("2026-08-17", "再試験推奨期間(4年生のみ)"): "2026-08-18",
    ("2026-08-25", "再試験推奨期間(4年生除く)"): "2026-08-28",
    ("2027-01-23", "冬の寮祭"): "2027-01-24",
}
FOOTNOTE_EVENTS = (
    ("2026-07-04", "2026-07-05", "地区高専体育大会ソフトテニス競技（開催校）"),
    ("2026-07-18", "2026-07-20", "全国高専サッカー選手権予選北信越大会（開催校）"),
    ("2026-08-21", "2026-09-07", "全国高専体育大会"),
    ("2026-12-19", "2026-12-23", "全国高専体育大会（サッカー）"),
)
CALENDAR_SPLITS = {
    "始業式 専攻科履修ガイダンス": ("始業式", "専攻科履修ガイダンス"),
    "課外活動報告会 午後：学生会行事": ("課外活動報告会", "学生会行事（午後）"),
    "後期始業式 課外活動報告会": ("後期始業式", "課外活動報告会"),
    "特別授業日 専攻科ﾌｫｰﾗﾑ 進路ｶﾞｲﾀﾞﾝｽ②": ("特別授業日", "専攻科フォーラム", "進路ガイダンス②"),
    "再試験期間(8/17～9/18) 再試験推奨期間(4年生のみ)": ("再試験期間(8/17～9/18)", "再試験推奨期間(4年生のみ)"),
}


def event_range(day, label):
    if match := DATE_RANGE.search(label):
        month, first_day, last_month, last_day = match.groups()
        start_month = int(month)
        end_month = int(last_month or month)
        start = min(
            (date(year, start_month, int(first_day)) for year in range(day.year - 1, day.year + 2)),
            key=lambda candidate: abs(candidate - day),
        )
        end = date(start.year + (end_month < start_month), end_month, int(last_day))
        return start.isoformat(), end.isoformat(), (label[:match.start()] + label[match.end():]).strip()
    value = day.isoformat()
    return value, MANUAL_EVENT_RANGES.get((value, label), value), label


def calendar_rows(page):
    boundaries = sorted(
        line["top"] for line in page.lines
        if line["y0"] == line["y1"] and line["width"] > 1280
    )
    if len(boundaries) != 33:
        raise ValueError(f"unexpected date grid on calendar page {page.page_number}")
    for index in range(6):
        calendar_month = (4 if page.page_number == 1 else 10) + index
        year = ACADEMIC_YEAR + (calendar_month > 12)
        month = (calendar_month - 1) % 12 + 1
        left, right = 131 + 214.35 * index, 309.5 + 214.35 * index
        chars = [c for c in page.chars if left < center_x(c) < right]
        for number in range(1, calendar.monthrange(year, month)[1] + 1):
            on_day = [c for c in chars if boundaries[number] < center_y(c) < boundaries[number + 1]]
            if not on_day:
                continue
            for line in extract_text(on_day, x_tolerance=2, y_tolerance=2).splitlines():
                label = line.strip()
                for name in CALENDAR_SPLITS.get(label, (label,)):
                    if name:
                        yield event_range(date(year, month, number), name)


def school_events(path):
    with pdfplumber.open(path) as pdf:
        if len(pdf.pages) != 2 or not all(page.extract_text().startswith("令和８年度 行事予定") for page in pdf.pages):
            raise ValueError("the 2026 annual calendar must have two pages")
        events = dict.fromkeys([*(event for page in pdf.pages for event in calendar_rows(page)), *FOOTNOTE_EVENTS])
    return sorted(
        (max(start, "2026-04-01"), end, label) for start, end, label in events
        if end >= "2026-04-01"
    )


def event_cohorts(label):
    name = unicodedata.normalize("NFKC", label)
    keeps_schoolwide = ("学科2~5年前期授業開始", "学科1~4年保護者会")
    if name in keeps_schoolwide:
        return ("",)
    year_group = re.match(r"^(?:学科(?:第)?)?([1-5])(?:~([1-5]))?(?:学)?年", name)
    if not year_group:
        return ("",)
    first, last = year_group.groups()
    grades = range(int(first), int(last or first) + 1)
    # First-year class IDs end in the group number, not the grade.
    return tuple(
        cohort for cohort, _ in FIRST_YEAR + UNDERGRAD
        if (1 if cohort.startswith("year1-") else int(cohort[-1])) in grades
    )


def dates(first, last):
    start = date.fromisoformat(first)
    end = date.fromisoformat(last)
    for i in range((end - start).days + 1):
        yield start + timedelta(days=i)


def day_rules(term_id, starts, ends, events):
    rules = {}

    def add(first, last, reason, weekday=0, cohorts=("",)):
        for current in dates(max(first, starts), min(last, ends)):
            if weekday == 0 and current.isoweekday() > 5:
                continue
            value = current.isoformat()
            for cohort in cohorts:
                rule = {"date": value, "weekday": weekday, "reason": reason}
                if cohort:
                    rule["cohortId"] = cohort
                rules[value, cohort] = rule

    no_classes = {
        "春季休業", "昭和の日", "憲法記念日", "みどりの日", "こどもの日", "振替休日", "海の日", "山の日", "夏季休業",
        "敬老の日", "休日", "秋分の日", "スポーツの日", "文化の日", "勤労感謝の日", "元日", "冬季休業", "成人の日",
        "建国記念の日", "天皇誕生日", "春分の日", "学年末休業",
    }
    add("2026-04-01", "2026-04-06", "授業開始前")
    add("2026-05-01", "2026-05-01", "水曜授業", 3)
    add("2026-07-21", "2026-07-21", "月曜授業", 1)
    add("2026-07-29", "2026-08-05", "前期末試験")
    add("2026-08-06", "2026-08-10", "試験返却日（短縮授業）")
    add("2026-09-24", "2026-09-24", "後期始業式・特別授業日")
    add("2026-10-14", "2026-10-14", "月曜授業", 1)
    add("2026-11-26", "2026-11-26", "月曜授業", 1)
    add("2027-01-14", "2027-01-14", "校内一斉試験の日")
    add("2027-02-04", "2027-02-09", "補講日")
    add("2027-02-10", "2027-02-17", "学年末試験")
    add("2027-02-18", "2027-02-22", "試験返却日（短縮授業）")
    add("2027-02-23", "2027-03-31", "定期授業期間終了")
    for first, last, reason in events:
        if reason in no_classes or reason.startswith("臨時休業"):
            add(first, last, reason)

    if term_id.startswith("undergrad"):
        year1 = tuple(key for key, _ in FIRST_YEAR)
        years1_to_3 = year1 + tuple(key for key, _ in UNDERGRAD if key[-1] in "23")
        year2 = tuple(key for key, _ in UNDERGRAD if key.endswith("2"))
        add("2026-04-07", "2026-04-08", "学科1年研修", cohorts=year1)
        add("2026-06-02", "2026-06-08", "学科1〜3年前期中間試験", cohorts=years1_to_3)
        add("2026-07-29", "2026-07-29", "学科1年水曜授業", 3, year1)
        add("2026-07-30", "2026-07-30", "学科1年火曜授業", 2, year1)
        add("2026-11-19", "2026-11-26", "学科1〜3年後期中間試験", cohorts=years1_to_3)
        add("2027-01-13", "2027-01-15", "学科2年スキー合宿研修", cohorts=year2)
        add("2027-01-13", "2027-01-13", "補講日")
        add("2027-01-15", "2027-01-15", "補講日")
        add("2027-01-19", "2027-01-19", "学科補講日")
    else:
        add("2026-07-30", "2026-07-30", "専攻科火曜授業", 2)
        add("2026-08-04", "2026-08-04", "専攻科木曜授業", 4)
        add("2026-08-05", "2026-08-05", "専攻科月曜授業", 1)
        add("2026-12-02", "2026-12-02", "専攻科試験返却日（短縮授業）")
        add("2027-02-10", "2027-02-10", "専攻科木曜授業", 4)
    return [rule for _, rule in sorted(rules.items())]


def build_terms(timetable_pdf, calendar_pdf):
    events = school_events(calendar_pdf)
    for timing, cells in zip(TERM_WINDOWS, timetable_cells(timetable_pdf), strict=True):
        term_id, label, starts, ends = timing
        undergrad = term_id.startswith("undergrad")
        cohorts = FIRST_YEAR + UNDERGRAD if undergrad else ADVANCED
        courses, lessons = build_timetable(cells, undergrad)
        school = []
        if undergrad:
            # Annual events belong to exactly one publication. The reader loads
            # same-year school-wide events when viewing a different term.
            for first, last, name in events:
                if not starts <= first <= ends:
                    continue
                for cohort in event_cohorts(name):
                    event = {"id": f"event-{digest(first + name + cohort)}", "name": name, "startsOn": first, "endsOn": last}
                    if cohort:
                        event["cohortId"] = cohort
                    school.append(event)
        rules = day_rules(term_id, starts, ends, events)
        notes = [
            "授業時刻は授業時間表の時限例に基づきます。短縮授業・補講・試験の個別時刻は行事予定表に記載がないため、通常授業の予定を表示せず行事として掲載します。",
            "日付未定の行事は原資料を参照してください（4月下旬の寮生総会、11月下旬の進路ガイダンス③）。",
        ]
        if undergrad:
            notes.append("8限単独・9限を含む授業の時刻は原資料に記載がありません。")
        if term_id in {"undergrad-first", "advanced-1", "advanced-2"}:
            notes.append("前期のプログラム研究セミナーの9・10限は原資料に曜日の記載がありません。")
        if any(rule["weekday"] == 1 for rule in rules) and undergrad:
            notes.append("月曜授業への振替は月曜の時限とSHRを使用します。振替日固有の時刻は行事予定表に記載がありません。")
        yield {
            "id": f"{ACADEMIC_YEAR}-{term_id}", "academicYear": ACADEMIC_YEAR, "name": label,
            "startsOn": starts, "endsOn": ends,
            "cohorts": [{"id": key, "name": name} for key, name in cohorts],
            "courses": courses, "lessons": lessons, "events": school,
            "dayRules": rules, "overrides": [],
            "sources": [
                {"name": "令和8年度授業時間表（提供資料）"},
                {"name": "令和8年度 長岡工業高等専門学校行事予定", "url": CALENDAR_URL},
            ],
            "notes": notes,
        }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("timetable", type=Path)
    parser.add_argument("calendar", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    terms = list(build_terms(args.timetable, args.calendar))
    args.output.mkdir(parents=True, exist_ok=True)
    for term in terms:
        target = args.output / f"{term['id']}.json"
        target.write_text(json.dumps(term, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        print(f"{target.name}: {len(term['cohorts'])} cohorts, {len(term['courses'])} courses, {len(term['lessons'])} lessons, {len(term['events'])} events")


if __name__ == "__main__":
    main()
