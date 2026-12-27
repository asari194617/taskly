import { expect, test, type Page } from "@playwright/test";

test.use({ serviceWorkers: "block" });

const cohort = { id: "ec5", name: "電子制御工学科5年" };
const term = {
  id: "2026-undergrad-second", academicYear: 2026, name: "学科 後期",
  startsOn: "2026-09-25", endsOn: "2027-02-22", cohorts: [cohort], revision: 0,
};
const course = {
  id: "control", name: "制御工学", courseCode: "14-0098", subjectId: 5, cohortIds: [cohort.id],
  syllabusUrl: "https://syllaget.crystaworld.dev/subject/1000",
  aliases: ["制御"], instructors: ["長岡"],
};
const lesson = {
  id: "lesson-1", cohortId: cohort.id, courseId: course.id, weekday: 1,
  period: "1–2", startsAt: "08:40", endsAt: "10:10", room: "講義室",
};
const event = { id: "festival", name: "未工祭", startsOn: "2026-10-31", endsOn: "2026-11-01" };

async function mockAcademicAPI(page: Page, terms = [term]) {
  let assignmentFilter: Record<string, unknown> | undefined;
  await page.addInitScript(() => localStorage.setItem("display_lang", "ja"));
  await page.route("**/graphql", async (route) => {
    const headers = {
      "Access-Control-Allow-Origin": new URL(page.url()).origin,
      "Access-Control-Allow-Credentials": "true",
      "Access-Control-Allow-Headers": "Content-Type, X-Client-Platform",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
    };
    if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers });
    const { query, variables } = route.request().postDataJSON();
    if (query.includes("tasks(")) {
      assignmentFilter = variables;
      const item = { id: 22, title: "演習レポート", subject_id: course.subjectId, deadline: "2026-10-09" };
      return route.fulfill({ headers, json: { data: { tasks: { items: [item], next_cursor: null } } } });
    }
    return route.fulfill({ headers, json: { data: { me: { id: 1, email: "student@example.com", is_agreed_policies: true } } } });
  });
  await page.route((url) => url.pathname.startsWith("/academic/"), async (route) => {
    const url = new URL(route.request().url());
    const headers = {
      "Access-Control-Allow-Origin": new URL(page.url()).origin,
      "Access-Control-Allow-Credentials": "true",
      "Access-Control-Allow-Headers": "X-Client-Platform",
    };
    if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers });
    if (url.pathname === "/academic/terms") return route.fulfill({ headers, json: terms });
    if (url.pathname === "/academic/links") {
      return route.fulfill({
        headers,
        json: { destinations: [{ termId: term.id, courseId: course.id, subjectId: course.subjectId, cohortId: cohort.id }] },
      });
    }
    const occurrences = url.searchParams.get("from") === "2026-10-05" ? [{
      ...lesson, id: "occurrence-1", lessonId: lesson.id, date: "2026-10-06",
      changed: true, room: "実験室", reason: "火曜へ振替",
    }] : [];
    const events = url.searchParams.get("from") === "2026-04-01" ? [event] : [];
    return route.fulfill({
      headers,
      json: { term, cohort, courses: [course], lessons: [lesson], occurrences, events, sources: [], selectedCourseCodes: [] },
    });
  });
  return () => assignmentFilter;
}

test("授業変更からシラバスと課題へ移動し、年間行事と iCal の購読先を開ける", async ({ page }) => {
  const assignmentFilter = await mockAcademicAPI(page);
  await page.goto("/timetable?week=2026-10-05");

  await expect(page.getByRole("link", { name: "時間割", exact: true })).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("cell", { name: /制御工学/ })).toHaveAttribute("rowspan", "2");
  await page.getByRole("button", { name: /制御工学.*実験室/ }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("heading", { name: "制御工学" })).toBeVisible();
  await expect(dialog.getByText("火曜へ振替")).toBeVisible();
  await expect(dialog.getByRole("link", { name: /シラバスを開く/ })).toHaveAttribute("href", course.syllabusUrl);
  await expect(dialog.getByText("演習レポート")).toBeVisible();
  expect(assignmentFilter()).toMatchObject({ subject_id: course.subjectId });
  await expect(dialog.getByRole("link", { name: "この科目の課題一覧へ" })).toHaveAttribute("href", "/home?subject_id=5");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: /制御工学.*実験室/ })).toBeFocused();

  await page.getByRole("tab", { name: "科目を探す", exact: true }).click();
  await page.getByRole("searchbox").fill("１４-００９８ 長岡");
  await expect(page.getByRole("button", { name: /制御工学/ })).toBeVisible();
  await page.getByRole("searchbox").fill("該当なし");
  await expect(page.getByText("該当する科目がありません。")).toBeVisible();

  await page.getByRole("tab", { name: "年間行事", exact: true }).click();
  await expect(page.getByText("未工祭")).toBeVisible();
  await page.getByRole("button", { name: "iCalを購読" }).click();
  await expect(page.getByRole("textbox", { name: "購読URL" })).toHaveValue(/\/academic\/calendar\/ec5\.ics$/);
});

test("課題からのリンクがモバイルでも科目の詳細を開く", async ({ page }) => {
  await mockAcademicAPI(page);
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/timetable?subject=5&week=2026-10-05");
  await expect(page.getByRole("dialog").getByRole("heading", { name: "制御工学" })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: /火.*6/ }).click();
  await expect(page.getByRole("button", { name: /制御工学.*実験室/ })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
});

test("学期に年度を表示し、指定した学年・学科がある学期を開く", async ({ page }) => {
  const advanced = { ...term, id: "2026-advanced-3", name: "専攻科 第3学期", cohorts: [{ id: "em1", name: "専攻科1年" }] };
  await mockAcademicAPI(page, [advanced, term]);
  await page.goto("/timetable?cohort=ec5");
  await expect(page.getByRole("combobox", { name: "年度・学期" })).toHaveValue(term.id);
  await expect(page.getByRole("option", { name: "2026年度 学科 後期" })).toHaveCount(1);
  await expect(page.getByRole("combobox", { name: "学年・学科" })).toHaveValue(cohort.id);

  await page.goto(`/timetable?term=${advanced.id}&cohort=ec5`);
  await expect(page.getByRole("combobox", { name: "学年・学科" })).toHaveValue("");
  await expect(page.getByText(/指定された学年・学科はこの学期にありません/)).toBeVisible();
});

test("初回表示では電子制御工学科4年の現在の学期を日本時間で選ぶ", async ({ page }) => {
  const ec4 = { id: "ec4", name: "電子制御工学科 4年" };
  const current = { ...term, cohorts: [cohort, ec4] };
  const previous = { ...current, id: "2026-undergrad-first", name: "学科 前期", startsOn: "2026-04-01", endsOn: "2026-09-24" };
  const future = { ...previous, id: "2027-undergrad-first", academicYear: 2027, startsOn: "2027-04-01", endsOn: "2027-09-24" };
  const advanced = { ...current, id: "2026-advanced-3", name: "専攻科 第3学期", cohorts: [{ id: "em1", name: "専攻科1年" }] };
  await mockAcademicAPI(page, [future, advanced, current, previous]);
  await page.clock.setFixedTime(new Date("2026-09-24T15:30:00Z"));

  await page.goto("/timetable");
  await expect(page.getByRole("combobox", { name: "年度・学期" })).toHaveValue(current.id);
  await expect(page.getByRole("combobox", { name: "学年・学科" })).toHaveValue(ec4.id);

  await page.goto(`/timetable?term=${previous.id}&cohort=${cohort.id}`);
  await expect(page.getByRole("combobox", { name: "年度・学期" })).toHaveValue(previous.id);
  await expect(page.getByRole("combobox", { name: "学年・学科" })).toHaveValue(cohort.id);
});
