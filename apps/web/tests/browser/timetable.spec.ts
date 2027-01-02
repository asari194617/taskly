import { expect, test, type Page } from "@playwright/test";
import { contrastRatio, textContrast } from "./text-contrast";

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

async function mockAcademicAPI(page: Page, terms = [term], courses = [course], timetable?: typeof lesson[]) {
  let assignmentFilter: Record<string, unknown> | undefined;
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
    const from = url.searchParams.get("from");
    const occurrences = from && timetable ? timetable.map((entry) => {
      const date = new Date(`${from}T00:00:00Z`);
      date.setUTCDate(date.getUTCDate() + entry.weekday - 1);
      return { ...entry, date: date.toISOString().slice(0, 10), lessonId: entry.id };
    }) : from === "2026-10-05" ? [{
      ...lesson, id: "occurrence-1", lessonId: lesson.id, date: "2026-10-06",
      changed: true, room: "実験室", reason: "火曜へ振替",
    }] : [];
    const events = from === "2026-04-01" || (timetable && from === "2026-10-05") ? [event] : [];
    return route.fulfill({
      headers,
      json: {
        term, cohort, courses, lessons: timetable ?? [lesson], occurrences, events, selectedCourseCodes: [],
        sources: [{ name: "授業時間割の出典", url: "https://example.test/timetable" }],
        notes: ["試験日程の注記"],
      },
    });
  });
  return () => assignmentFilter;
}

function deferResponse() {
  let release!: () => void;
  const wait = new Promise<void>((resolve) => { release = resolve; });
  return { wait, release };
}

for (const width of [390, 1280]) {
  test(`時間割の読み込み前後で時限の行数と高さを保つ (${width}px)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.clock.setFixedTime(new Date("2026-10-05T03:00:00Z"));
    const timetable = ["SHR", "1–2", "3–4", "5–6", "7–8"].map((period, index) => ({
      ...lesson, period, id: `period-${index}`,
    }));
    await mockAcademicAPI(page, [term], [course], timetable);
    const terms = deferResponse();
    const firstWeek = deferResponse();
    const nextWeek = deferResponse();
    await page.route((url) => url.pathname.startsWith("/academic/terms"), async (route) => {
      if (route.request().method() === "GET") {
        const url = new URL(route.request().url());
        if (url.pathname === "/academic/terms") await terms.wait;
        else if (url.searchParams.get("from") === "2026-10-05") await firstWeek.wait;
        else if (url.searchParams.get("from") === "2026-10-12") await nextWeek.wait;
      }
      await route.fallback();
    });
    await page.goto("/timetable");

    const mobile = width < 1024;
    const grid = page.locator(`[data-timetable-grid="${mobile ? "day" : "week"}"]:visible`);
    const rows = grid.locator(mobile ? "ol > li" : "tbody > tr");
    const measure = async () => ({ ...(await grid.boundingBox())!, rows: await rows.evaluateAll((items) => items.map((item) => item.getBoundingClientRect().height)) });
    const count = mobile ? 5 : 9;
    const week = page.getByRole("tabpanel", { name: "週ごと" });
    const status = week.getByRole("status").filter({ hasText: "読み込み中" });
    await expect(rows).toHaveCount(count);
    const bootstrap = await measure();
    terms.release();
    await expect(status).toHaveCount(1);
    await expect(rows).toHaveCount(count);
    const initialPending = await measure();
    firstWeek.release();
    await expect(week.getByRole("button", { name: /制御工学/ })).toHaveCount(5);
    await expect(week.getByRole("heading", { name: "この週の行事" })).toBeVisible();
    await expect(rows).toHaveCount(count);
    const initialLoaded = await measure();
    for (const [stage, pending] of Object.entries({ bootstrap, initialPending })) {
      expect(Math.abs(pending.y - initialLoaded.y), `${stage} top: ${pending.y} → ${initialLoaded.y}`).toBeLessThanOrEqual(1);
      expect(Math.abs(pending.height - initialLoaded.height), `${stage} rows: ${pending.rows} → ${initialLoaded.rows}`).toBeLessThanOrEqual(1);
    }

    await week.getByRole("button", { name: "次の週" }).click();
    await expect(status).toHaveCount(1);
    await expect(rows).toHaveCount(count);
    const nextPending = (await grid.boundingBox())!;
    nextWeek.release();
    await expect(week.getByRole("button", { name: /制御工学/ })).toHaveCount(5);
    await expect(rows).toHaveCount(count);
    const nextLoaded = (await grid.boundingBox())!;
    expect(Math.abs(nextPending.y - nextLoaded.y)).toBeLessThanOrEqual(1);
    expect(Math.abs(nextPending.height - nextLoaded.height)).toBeLessThanOrEqual(1);
  });
}

test("今日の授業カードで時刻と教室名のコントラストを保つ", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-10-05T03:00:00Z"));
  await mockAcademicAPI(page, [term], [course], [lesson]);
  await page.goto("/timetable");
  const card = page.getByRole("tabpanel", { name: "週ごと" }).getByRole("button", { name: /制御工学/ });
  for (const text of ["08:40–10:10", "講義室"]) {
    const label = card.getByText(text, { exact: true });
    await expect(label).toBeVisible();
    expect(await textContrast(label)).toBeGreaterThanOrEqual(4.5);
    await card.hover();
    expect(await textContrast(label)).toBeGreaterThanOrEqual(4.5);
    await page.mouse.move(0, 0);
  }
});

test("モバイルの時間割では選択した曜日だけに下線を表示する", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 820 });
  await page.clock.setFixedTime(new Date("2026-10-05T03:00:00Z"));
  await mockAcademicAPI(page, [term], [course], [lesson]);
  await page.goto("/timetable");
  for (const name of ["週ごと", "基本時間割"]) {
    await page.getByRole("tab", { name, exact: true }).click();
    const grid = page.getByRole("tabpanel", { name }).locator('[data-timetable-grid="day"]');
    const monday = grid.getByRole("button", { name: /^月/ });
    const tuesday = grid.getByRole("button", { name: /^火/ });
    await expect(monday).toHaveAttribute("aria-pressed", "true");
    await tuesday.press("Space");
    await page.keyboard.press("Tab");
    await expect(monday).toHaveCSS("border-bottom-color", "rgba(0, 0, 0, 0)");
    await expect(tuesday).toHaveAttribute("aria-pressed", "true");
    await expect(tuesday).toHaveCSS("border-bottom-width", "3px");
    expect(await contrastRatio(tuesday, "border")).toBeGreaterThanOrEqual(3);
  }
  await page.getByRole("tab", { name: "科目を探す" }).click();
  expect(await contrastRatio(page.getByRole("searchbox"), "placeholder")).toBeGreaterThanOrEqual(4.5);
});

test("授業のない曜日も読み込みが終わるまでスケルトンを表示する", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 900 });
  await page.clock.setFixedTime(new Date("2026-10-13T03:00:00Z"));
  await mockAcademicAPI(page, [term], [course], [lesson]);
  const nextWeek = deferResponse();
  await page.route((url) => url.pathname.startsWith(`/academic/terms/${term.id}`) && url.searchParams.get("from") === "2026-10-12", async (route) => {
    if (route.request().method() === "GET") await nextWeek.wait;
    await route.fallback();
  });
  await page.goto("/timetable?week=2026-10-05");
  const grid = page.locator('[data-timetable-grid="day"]');
  await expect(grid.getByRole("button", { name: /制御工学/ })).toBeVisible();
  await page.getByRole("button", { name: "次の週" }).click();
  const noClass = grid.getByText("この日の授業はありません。", { exact: true });
  await expect(grid.locator('[data-slot="skeleton"]').last()).toBeVisible();
  await expect(noClass).toBeHidden();
  const pending = (await grid.boundingBox())!;
  nextWeek.release();
  await expect(noClass).toBeVisible();
  const loaded = (await grid.boundingBox())!;
  expect(Math.abs(pending.height - loaded.height)).toBeLessThanOrEqual(1);
});

test("時間割の初回表示と週切り替えでスケルトンを表示する", async ({ page }) => {
  await mockAcademicAPI(page);
  const terms = deferResponse();
  const firstWeek = deferResponse();
  const nextWeek = deferResponse();
  await page.route((url) => url.pathname.startsWith("/academic/terms"), async (route) => {
    if (route.request().method() === "GET") {
      const url = new URL(route.request().url());
      if (url.pathname === "/academic/terms") await terms.wait;
      if (url.searchParams.get("from") === "2026-10-05") await firstWeek.wait;
      if (url.searchParams.get("from") === "2026-10-12") await nextWeek.wait;
    }
    await route.fallback();
  });

  await page.goto("/timetable?week=2026-10-05");
  const status = page.getByRole("status").filter({ hasText: "読み込み中" });
  const placeholder = status.locator('[data-slot="skeleton"]:visible').first();
  await expect(placeholder).toBeVisible();
  await expect(status.getByText("読み込み中", { exact: true })).toHaveClass("sr-only");
  await expect(page.getByRole("tabpanel")).toHaveCount(0);

  terms.release();
  const week = page.getByRole("tabpanel", { name: "週ごと" });
  await expect(week.getByRole("button", { name: "次の週" })).toBeEnabled();
  await expect(week.getByRole("status").locator('[data-slot="skeleton"]:visible').first()).toBeVisible();
  firstWeek.release();
  await expect(week.getByRole("button", { name: /制御工学/ })).toBeVisible();
  await expect(status).toHaveCount(0);

  const next = week.getByRole("button", { name: "次の週" });
  await next.click();
  await expect(next).toBeFocused();
  await expect(placeholder).toBeVisible();
  await expect(week.getByRole("button", { name: /制御工学/ })).toHaveCount(0);
  nextWeek.release();
  await expect(week.getByText("この週に登録された授業はありません。")).toBeVisible();
  await expect(status).toHaveCount(0);
});

test("授業変更からシラバスと課題へ移動し、時間割と年間行事の iCal 設定を開ける", async ({ page }) => {
  const assignmentFilter = await mockAcademicAPI(page);
  await page.goto("/timetable?week=2026-10-05");

  await expect(page.getByRole("link", { name: "時間割", exact: true })).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("cell", { name: /制御工学/ })).toHaveAttribute("rowspan", "2");
  await expect(page.getByText("出典", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("link", { name: /Syllagetでシラバスを探す/ })).toHaveAttribute("href", "https://syllaget.crystaworld.dev/");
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
  await expect(page.getByRole("link", { name: "時間割のiCal設定" })).toHaveAttribute("href", "/settings/ical?kind=timetable");
  await page.getByRole("link", { name: "年間行事のiCal設定" }).click();
  await expect(page).toHaveURL(/\/settings\/ical\?kind=events$/);
});

test("課題の iCal 設定リンクは課題一覧に表示される", async ({ page }) => {
  await mockAcademicAPI(page);
  const link = page.getByRole("link", { name: /課題のiCal設定/ });

  await page.goto("/home");
  await expect(link).toHaveAttribute("href", "/settings/ical?kind=tasks");
  await page.getByRole("button", { name: "新規作成", exact: true }).first().click();
  const dialog = page.getByRole("dialog", { name: "新規課題の作成" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("link", { name: /課題のiCal設定/ })).toHaveCount(0);

  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto("/tasks/new");
  await expect(page.locator("#app")).toHaveAttribute("data-ready", "true");
  await expect(page.getByRole("heading", { name: "新規課題の作成" })).toBeVisible();
  await expect(link).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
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
  const advancedCohort = { id: "em1", name: "専攻科1年" };
  const advanced = { ...term, id: "2026-advanced-3", name: "専攻科 第3学期", cohorts: [advancedCohort] };
  const empty = { ...term, id: "2026-advanced-4", name: "専攻科 第4学期", cohorts: [] };
  await mockAcademicAPI(page, [advanced, term, empty]);
  await page.goto("/timetable?cohort=ec5");
  const termSelect = page.getByRole("combobox", { name: "年度・学期" });
  const cohortSelect = page.getByRole("combobox", { name: "学年・学科" });
  await expect(termSelect).toHaveText("2026年度 学科 後期");
  await expect(cohortSelect).toHaveText(cohort.name);

  await termSelect.click();
  await page.getByRole("option", { name: "2026年度 専攻科 第3学期" }).click();
  await expect(cohortSelect).toHaveText(advancedCohort.name);

  await termSelect.click();
  await page.getByRole("option", { name: "2026年度 専攻科 第4学期" }).click();
  await expect(cohortSelect).toBeDisabled();
  await expect(page.getByText("この学期は学年・学科が登録されていません。")).toBeVisible();

  await page.goto(`/timetable?term=${advanced.id}&cohort=ec5`);
  await expect(cohortSelect).toHaveText("学年・学科を選択");
  await expect(page.getByText(/指定された学年・学科はこの学期にありません/)).toBeVisible();
  await cohortSelect.press("ArrowDown");
  const option = page.getByRole("option", { name: advancedCohort.name });
  await expect(option).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(cohortSelect).toHaveText(advancedCohort.name);
  await expect(cohortSelect).toBeFocused();
  await expect(page.getByRole("link", { name: "時間割のiCal設定" })).toHaveAttribute("href", "/settings/ical?kind=timetable");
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
  await expect(page.getByRole("combobox", { name: "年度・学期" })).toHaveText("2026年度 学科 後期");
  await expect(page.getByRole("combobox", { name: "学年・学科" })).toHaveText(ec4.name);

  await page.goto(`/timetable?term=${previous.id}&cohort=${cohort.id}`);
  await expect(page.getByRole("combobox", { name: "年度・学期" })).toHaveText("2026年度 学科 前期");
  await expect(page.getByRole("combobox", { name: "学年・学科" })).toHaveText(cohort.name);
});

test("科目の検索結果はスクロールで続きが表示され、絞り込みで先頭の件数に戻る", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 700 });
  const courses = Array.from({ length: 67 }, (_, index) => ({
    ...course,
    id: `course-${index + 1}`,
    name: `スクロール演習 ${String(index + 1).padStart(2, "0")}`,
    cohortIds: index === 66 ? [] : [cohort.id],
  }));
  await mockAcademicAPI(page, [term], courses);
  await page.goto(`/timetable?term=${term.id}&cohort=${cohort.id}`);
  await page.getByRole("tab", { name: "科目を探す", exact: true }).click();

  const searchPanel = page.getByRole("tabpanel", { name: "科目を探す" });
  const results = searchPanel.getByRole("list").getByRole("button");
  await expect(results).toHaveCount(32);
  await expect(searchPanel.getByRole("button", { name: "さらに表示", exact: true })).toHaveCount(0);

  await searchPanel.getByRole("button", { name: /スクロール演習 32/ }).scrollIntoViewIfNeeded();
  await expect(results).toHaveCount(64);
  await searchPanel.getByRole("button", { name: /スクロール演習 64/ }).scrollIntoViewIfNeeded();
  await expect(results).toHaveCount(67);

  const classFilter = searchPanel.getByRole("checkbox", { name: "この学年・学科のみ" });
  await classFilter.scrollIntoViewIfNeeded();
  await classFilter.check();
  await expect(searchPanel.getByText("66件の科目")).toBeVisible();
  await expect(results).toHaveCount(32);
  await searchPanel.getByRole("searchbox").fill("スクロール演習 66");
  await expect(results).toHaveCount(1);
  await expect(results.first()).toHaveText(/スクロール演習 66/);
});
