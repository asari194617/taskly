#!/usr/bin/env python3
"""Merge public Syllaget catalog metadata into a Taskly academic term."""

import argparse
import json
import re
import sys
import unicodedata
from collections import defaultdict
from dataclasses import dataclass
from hashlib import sha256
from pathlib import Path
from urllib.parse import parse_qs, urlsplit
from zipfile import BadZipFile, ZipFile


SITE = "https://syllaget.crystaworld.dev"
SCHOOL = "16"
UNDERGRAD_DEPARTMENTS = {"m": "12", "e": "13", "ec": "14", "s": "15", "c": "16"}
ADVANCED_DEPARTMENTS = {"em": "21", "as": "22", "ac": "23"}


def normalized(value):
    text = unicodedata.normalize("NFKC", value).casefold().replace("・", "")
    return "".join(text.split())


@dataclass(frozen=True)
class Cohort:
    grade: int
    departments: tuple[str, ...]


@dataclass(frozen=True)
class Syllabus:
    department: str
    code: str
    name: str
    elective: bool
    offerings: frozenset[tuple[int, str]]
    has_detail: bool
    official_url: str

    @property
    def course_code(self):
        return f"{self.department}-{self.code}"

    def url(self, year):
        return f"{SITE}/schools/{SCHOOL}/{year}/{self.department}/{self.code}"

    def catalog_id(self, shared_code):
        course_id = f"syllaget-{self.course_code.lower()}"
        if shared_code:
            identity = f"{normalized(self.name)}\n{self.official_url}"
            course_id += f"-{sha256(identity.encode()).hexdigest()[:12]}"
        return course_id


def cohort_scope(cohort_id):
    match = re.fullmatch(r"year1-([1-5])", cohort_id)
    if match:
        # 長岡高専の1年は混合学級。時間表の学科別授業は組順に M・E・EC・S・C。
        return Cohort(1, ("11", str(11 + int(match[1]))))

    match = re.fullmatch(r"(m|e|ec|s|c)([2-5])", cohort_id)
    if match:
        department, grade = match.groups()
        return Cohort(int(grade), (UNDERGRAD_DEPARTMENTS[department], "11", "17"))

    match = re.fullmatch(r"(em|as|ac)([12])", cohort_id)
    if match:
        department, grade = match.groups()
        return Cohort(int(grade), (ADVANCED_DEPARTMENTS[department], "24", "25"))

    raise ValueError(f"unknown cohort ID {cohort_id!r}")


def term_quarters(term_id):
    match = re.fullmatch(r"\d{4}-(undergrad-(first|second)|advanced-([1-4]))", term_id)
    if match is None:
        raise ValueError(f"cannot determine quarters for {term_id!r}; pass --quarters")
    semester, quarter = match.group(2, 3)
    if quarter:
        return (quarter,)
    return ("1", "2") if semester == "first" else ("3", "4")


def official_syllabus_url(value, department, code):
    parsed = urlsplit(value)
    params = parse_qs(parsed.query)
    codes = params.get("subject_id", params.get("subject_code", []))
    if (
        parsed.scheme == "https"
        and parsed.netloc == "syllabus.kosen-k.go.jp"
        and parsed.path == "/Pages/PublicSyllabus"
        and params.get("school_id") == [SCHOOL]
        and params.get("department_id") == [department]
        and len(codes) == 1
        and codes[0].rjust(4, "0") == code
    ):
        return value
    return ""


def read_catalog(names, read, year):
    school_path = rf"(?:(?:^|/)schools/{SCHOOL}/|^)"
    catalog_entry = re.compile(rf"{school_path}syllabuses/{year}/([0-9]+)\.json$")
    detail_entry = re.compile(
        rf"{school_path}syllabus_details/{year}/([0-9]+)/([A-Za-z0-9_-]+)\.json$"
    )
    detail_ids = {
        match.groups() for name in names if (match := detail_entry.search(name))
    }
    catalog = defaultdict(list)
    for name in sorted(names):
        match = catalog_entry.search(name)
        if not match:
            continue
        department = match[1]
        rows = json.loads(read(name))
        if not isinstance(rows, list):
            raise ValueError(f"{name}: expected an array of DepartmentSyllabus records")
        for row in rows:
            code = row["subject_code"]
            title = row["subject_name"].strip()
            if not re.fullmatch(r"[A-Za-z0-9_-]+", code) or not title:
                raise ValueError(f"{name}: invalid syllabus code or name")
            record = Syllabus(
                department=department,
                code=code,
                name=title,
                elective=not row["category"]["required"],
                offerings=frozenset(
                    (hours["grade"], quarter)
                    for hours in row["hour_per_week"]
                    for quarter in hours["quarter"]
                ),
                has_detail=(department, code) in detail_ids,
                official_url=official_syllabus_url(
                    row.get("syllabus_url", ""), department, code
                ),
            )
            if record not in catalog[record.course_code]:
                catalog[record.course_code].append(record)

    if not catalog:
        raise ValueError(
            f"no school {SCHOOL} catalog for {year}; check the data and academic year"
        )
    return catalog


def load_catalog(dataset, year):
    if dataset.is_dir():
        if dataset.name == "syllabuses":
            dataset = dataset.parent
        names = [
            path.relative_to(dataset).as_posix() for path in dataset.rglob("*.json")
        ]
        return read_catalog(names, lambda name: (dataset / name).read_bytes(), year)

    with ZipFile(dataset) as archive:
        return read_catalog(archive.namelist(), archive.read, year)


def add_metadata(course, syllabus, year, same_code):
    shared_code = len(same_code) > 1
    if not shared_code and re.fullmatch(r"[0-9]{2}-[0-9]{4}", syllabus.course_code):
        course["courseCode"] = syllabus.course_code
    else:
        # Taskly uses courseCode to find assignments and elective selections.
        course.pop("courseCode", None)
    if not shared_code and syllabus.has_detail:
        course["syllabusUrl"] = syllabus.url(year)
    elif (
        syllabus.official_url
        and sum(row.official_url == syllabus.official_url for row in same_code) == 1
    ):
        course["syllabusUrl"] = syllabus.official_url
    if normalized(syllabus.name) != normalized(course["name"]):
        aliases = course.setdefault("aliases", [])
        if all(normalized(alias) != normalized(syllabus.name) for alias in aliases):
            aliases.append(syllabus.name)
    course.setdefault("elective", syllabus.elective)


def match_name(exact, cohort_ids, scopes, eligible, syllabuses):
    if not cohort_ids:
        return []
    candidates = [
        syllabus_id for syllabus_id in exact if cohort_ids <= eligible[syllabus_id]
    ]
    primary_departments = {scopes[cohort_id].departments[0] for cohort_id in cohort_ids}
    if len(primary_departments) == 1:
        primary = [
            syllabus_id
            for syllabus_id in candidates
            if syllabuses[syllabus_id].department in primary_departments
        ]
        return primary or candidates
    return candidates


def linked_courses(term, catalog, overrides, quarters):
    year = term["academicYear"]
    scopes = {cohort["id"]: cohort_scope(cohort["id"]) for cohort in term["cohorts"]}
    syllabuses = {
        syllabus.catalog_id(len(rows) > 1): syllabus
        for rows in catalog.values()
        for syllabus in rows
    }
    if len(syllabuses) != sum(map(len, catalog.values())):
        raise ValueError("conflicting records have identical catalog identities")
    eligible = {
        syllabus_id: {
            cohort_id
            for cohort_id, cohort in scopes.items()
            if syllabus.department in cohort.departments
            and any(
                (cohort.grade, quarter) in syllabus.offerings for quarter in quarters
            )
        }
        for syllabus_id, syllabus in syllabuses.items()
    }
    by_name = defaultdict(list)
    for syllabus_id, syllabus in syllabuses.items():
        by_name[normalized(syllabus.name)].append(syllabus_id)
    by_course = defaultdict(set)
    for lesson in term["lessons"]:
        by_course[lesson["courseId"]].add(lesson["cohortId"])

    course_ids = {course["id"] for course in term["courses"]}
    unknown = overrides.keys() - course_ids
    if unknown:
        raise ValueError(
            f"match overrides reference unknown courses: {', '.join(sorted(unknown))}"
        )

    report = {"matches": [], "unmatched": [], "added": []}
    present = set()
    for course in term["courses"]:
        course_id = course["id"]
        cohort_ids = by_course[course_id] | set(course.get("cohortIds", []))
        entry = {
            "courseId": course_id,
            "name": course["name"],
            "cohortIds": sorted(cohort_ids),
        }
        names = [course["name"], *course.get("aliases", [])]
        exact = sorted(
            {syllabus_id for name in names for syllabus_id in by_name[normalized(name)]}
        )
        if course_id in overrides:
            target = overrides[course_id]
            if target in syllabuses:
                candidates = [target]
            elif target in catalog and len(catalog[target]) == 1:
                candidates = [catalog[target][0].catalog_id(False)]
            else:
                raise ValueError(
                    f"{course_id}: override must identify one syllabus for {year}: {target!r}"
                )
        elif course_id in syllabuses:
            candidates = [course_id]
        elif course.get("courseCode"):
            code = course["courseCode"]
            rows = catalog.get(code, [])
            if len(rows) == 1:
                candidates = [rows[0].catalog_id(False)]
            else:
                candidates = [
                    syllabus_id
                    for syllabus_id in exact
                    if syllabuses[syllabus_id].course_code == code
                    and cohort_ids <= eligible[syllabus_id]
                ]
        else:
            candidates = match_name(exact, cohort_ids, scopes, eligible, syllabuses)
            entry["nameMatches"] = exact

        if len(candidates) != 1:
            report["unmatched"].append({**entry, "candidates": candidates})
            continue
        syllabus_id = candidates[0]
        syllabus = syllabuses[syllabus_id]
        add_metadata(course, syllabus, year, catalog[syllabus.course_code])
        present.add(syllabus_id)
        report["matches"].append(
            {
                **entry,
                "syllabusId": syllabus_id,
                "syllabusUrl": course.get("syllabusUrl"),
            }
        )

    for course_id, cohort_ids in sorted(eligible.items()):
        if not cohort_ids or course_id in present:
            continue
        if course_id in course_ids:
            raise ValueError(
                f"catalog course ID collides with existing course ID {course_id}"
            )
        syllabus = syllabuses[course_id]
        course = {
            "id": course_id,
            "name": syllabus.name,
            "cohortIds": sorted(cohort_ids),
        }
        add_metadata(course, syllabus, year, catalog[syllabus.course_code])
        term["courses"].append(course)
        report["added"].append(
            {
                "syllabusId": course_id,
                "name": course["name"],
                "syllabusUrl": course.get("syllabusUrl"),
            }
        )

    if all(source.get("url", "").rstrip("/") != SITE for source in term["sources"]):
        term["sources"].append({"name": "Syllaget", "url": SITE})
    return report


def write_json(path, value):
    path.write_text(
        json.dumps(value, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "dataset", type=Path, help="Syllaget archive or extracted JSON directory"
    )
    parser.add_argument("term", type=Path, help="Taskly academic term JSON")
    parser.add_argument(
        "-o", "--output", type=Path, required=True, help="Augmented term JSON"
    )
    parser.add_argument(
        "--matches",
        type=Path,
        help="JSON object mapping Taskly course IDs to course codes or report syllabus IDs",
    )
    parser.add_argument(
        "--report",
        type=Path,
        help="JSON report of matched, unmatched, and added courses",
    )
    parser.add_argument(
        "--quarters",
        choices=("1", "2", "3", "4"),
        nargs="+",
        help="Override quarters for this term",
    )
    args = parser.parse_args()

    try:
        term = json.loads(args.term.read_text(encoding="utf-8"))
        if (
            type(term["academicYear"]) is not int
            or not 2000 <= term["academicYear"] <= 9998
        ):
            raise ValueError("expected a four-digit academicYear")
        catalog = load_catalog(args.dataset, term["academicYear"])
        overrides = (
            json.loads(args.matches.read_text(encoding="utf-8")) if args.matches else {}
        )
        report = linked_courses(
            term, catalog, overrides, args.quarters or term_quarters(term["id"])
        )
        write_json(args.output, term)
        if args.report:
            write_json(args.report, report)
    except (OSError, ValueError, BadZipFile, KeyError, TypeError) as exc:
        parser.exit(1, f"{parser.prog}: {exc}\n")

    print(
        f"{len(report['matches'])} matched, {len(report['unmatched'])} unmatched, "
        f"{len(report['added'])} catalog courses added",
        file=sys.stderr,
    )


if __name__ == "__main__":
    main()
