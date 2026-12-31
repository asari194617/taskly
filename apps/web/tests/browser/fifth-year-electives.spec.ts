import { expect, test, type Page } from "@playwright/test";

test.use({ serviceWorkers: "block" });

type StoredPlan = { revision: number; selection: string };
const empty: StoredPlan = { revision: 0, selection: '{"preferences":{},"electives":[]}' };

async function mockSession(
  page: Page,
  account: () => number | null,
  agreed = true,
  database = new Map<number, StoredPlan>(),
) {
  const mock = { beforeSave: async () => true };
  await page.route("**/graphql", async (route) => {
    const headers = {
      "Access-Control-Allow-Origin": new URL(page.url()).origin,
      "Access-Control-Allow-Credentials": "true",
      "Access-Control-Allow-Headers": "Content-Type, X-Client-Platform",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
    };
    if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers });
    const id = account();
    if (!id) return route.fulfill({ headers, status: 401, json: { errors: [{ message: "unauthorized" }] } });
    const { query, variables } = route.request().postDataJSON();
    if (query.includes("saveFifthYearElectivePlan")) {
      if (!await mock.beforeSave()) {
        return route.fulfill({ headers, status: 503, json: { errors: [{ message: "unavailable" }] } });
      }
      if ((database.get(id) ?? empty).revision !== variables.revision) {
        return route.fulfill({ headers, status: 400, json: { errors: [{ message: "elective selection has changed" }] } });
      }
      const revision = variables.revision + 1;
      database.set(id, { revision, selection: variables.selection });
      return route.fulfill({ headers, json: { data: { saveFifthYearElectivePlan: revision } } });
    }
    if (query.includes("fifthYearElectivePlan")) {
      return route.fulfill({ headers, json: { data: { fifthYearElectivePlan: database.get(id) ?? empty } } });
    }
    return route.fulfill({ headers, json: { data: { me: { id, is_agreed_policies: agreed } } } });
  });
  return mock;
}

test("時間割から開いた選択科目だけを表示し、同じ年度の時間割に戻れる", async ({ page }) => {
  await mockSession(page, () => 1);
  await page.route("**/academic/links", (route) => {
    const headers = {
      "Access-Control-Allow-Origin": new URL(page.url()).origin,
      "Access-Control-Allow-Credentials": "true",
      "Access-Control-Allow-Headers": "X-Client-Platform",
      "Access-Control-Allow-Methods": "GET, OPTIONS",
    };
    if (route.request().method() === "OPTIONS") return route.fulfill({ headers, status: 204 });
    return route.fulfill({
      headers,
      json: { subjects: [], destinations: [
        { academicYear: 2027, courseCode: "14-0113", termId: "2027-first", cohortId: "ec5", courseId: "data-comms" },
        { academicYear: 2026, courseCode: "14-0113", termId: "2026-first", cohortId: "ec5", courseId: "data-comms" },
        { academicYear: 2026, courseCode: "14-0098", termId: "2026-first", cohortId: "ec5", courseId: "economics" },
      ] },
    });
  });
  await page.goto("/fifth-year-electives?course_code=14-0113");
  await expect(page.getByRole("button", { name: "データ通信工学の詳細" })).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByRole("button", { name: "哲学を第1希望にする" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "時間割を見る" })).toHaveAttribute("href", "/timetable?courseCode=14-0113&year=2027&term=2027-first&cohort=ec5&course=data-comms");
  await page.getByRole("button", { name: "すべての選択科目を表示" }).click();
  await expect(page).toHaveURL(/\/fifth-year-electives$/);
  await expect(page.getByRole("button", { name: "哲学を第1希望にする" })).toBeVisible();
  await page.getByRole("button", { name: "経済学の詳細" }).click();
  await expect(page.getByRole("link", { name: "2026年度の時間割（参考）" })).toHaveAttribute("href", "/timetable?courseCode=14-0098&year=2026&term=2026-first&cohort=ec5&course=economics");
});

test("希望順位と開講枠を反映し、履修プランをアカウント別に復元する", async ({ page }) => {
  let account = 1;
  const database = new Map<number, StoredPlan>();
  await mockSession(page, () => account, true, database);
  await page.addInitScript(() => {
    localStorage.setItem("taskly:fifth-year-electives:2027:1", '{"preferences":{"general-1":["14-0100"]},"electives":[]}');
  });
  await page.goto("/fifth-year-electives?entry=menu-test");
  await expect(page.getByRole("heading", { name: "選択した単位" })).toBeVisible();
  const menu = page.getByRole("button", { name: /アカウントメニュー/ });
  const plannerLink = page.getByRole("menuitem", { name: "5年次の選択科目" });
  await expect(async () => {
    if (await menu.getAttribute("aria-expanded") === "false") await menu.click();
    await expect(plannerLink).toBeVisible({ timeout: 500 });
  }).toPass();
  await plannerLink.click();
  await expect(page).toHaveURL(/\/fifth-year-electives$/);
  await expect(page.getByRole("progressbar", { name: "選択合計" })).toHaveAttribute("value", "0");

  await page.getByRole("button", { name: "哲学を第2希望にする" }).click();
  await expect(page.getByRole("progressbar", { name: "一般選択" })).toHaveAttribute("value", "1");
  await page.getByRole("button", { name: "経済学を第1希望にする" }).click();
  await expect(page.getByRole("progressbar", { name: "一般選択" })).toHaveAttribute("value", "1");
  await expect(page.getByText("第2希望 哲学")).toBeVisible();

  await page.getByRole("tab", { name: "専門選択", exact: true }).click();
  const add = page.getByRole("button", { name: "データ通信工学を追加", pressed: false });
  await expect(add).toHaveText("追加");
  await add.click();
  const remove = page.getByRole("button", { name: "データ通信工学を外す", pressed: true });
  await expect(remove).toHaveText("外す");
  await remove.click();
  await expect(add).toHaveText("追加");
  await add.click();
  await page.getByRole("tab", { name: "他学科開放", exact: true }).click();
  await expect(page.getByRole("button", { name: "構造解析学Ⅰを追加" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "データ通信工学を外す" })).toBeVisible();
  await page.getByRole("button", { name: "建築学概論を追加" }).click();
  await expect(page.getByText("今回の申請 3単位", { exact: false })).toBeVisible();
  await expect(page.getByRole("progressbar", { name: "選択合計" })).toHaveAttribute("value", "4");

  await expect.poll(() => JSON.parse(database.get(1)?.selection ?? "{}").electives).toEqual(["14-0113", "16-0102"]);
  await expect(page.getByText("保存中…")).toBeHidden();
  const anotherDevice = await page.context().browser()!.newPage();
  await mockSession(anotherDevice, () => 1, true, database);
  await anotherDevice.goto("/fifth-year-electives");
  await expect(anotherDevice.getByRole("progressbar", { name: "選択合計" })).toHaveAttribute("value", "4");
  await anotherDevice.close();

  await page.reload();
  await expect(page.getByRole("progressbar", { name: "選択合計" })).toHaveAttribute("value", "4");
  await page.getByRole("button", { name: "データ通信工学を選択から外す" }).click();
  await expect(page.getByRole("progressbar", { name: "選択合計" })).toHaveAttribute("value", "2");
  await expect(page.getByRole("link", { name: /受講申請フォーム/ })).toHaveAttribute("href", "https://forms.cloud.microsoft/r/RTYHD6zzyV");

  await expect(page.getByText("保存中…")).toBeHidden();
  account = 2;
  await page.reload();
  await expect(page.getByRole("progressbar", { name: "選択合計" })).toHaveAttribute("value", "0");
});

test("絞り込み中も選択を保持し、開講枠が重なる科目の追加を防ぐ", async ({ page }) => {
  await mockSession(page, () => 1);
  await page.goto("/fifth-year-electives");
  await page.getByRole("tab", { name: "専門選択", exact: true }).click();
  await expect(page.getByText(/水曜.*3・4限|火曜.*5・6限/)).toHaveCount(0);

  const filterButton = page.getByRole("button", { name: "絞り込み", exact: true });
  await expect(page.getByRole("combobox", { name: "開講期", exact: true })).toBeHidden();
  await filterButton.click();
  const filters = page.getByRole("dialog", { name: "科目の絞り込み" });
  async function selectFilter(label: string, option: string) {
    await filters.getByRole("combobox", { name: label, exact: true }).click();
    await page.getByRole("option", { name: option, exact: true }).click();
  }
  await selectFilter("開講期", "前期");
  await selectFilter("単位種別", "学修単位");
  await selectFilter("単位数", "2単位");
  await expect(page.getByRole("button", { name: "ロボット工学を追加", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "材料力学Ⅱを追加", exact: true })).toHaveCount(0);
  await filters.getByRole("button", { name: "閉じる" }).click();
  await expect(filters).toBeHidden();
  await expect(filterButton).toHaveAccessibleDescription(/3件/);
  await page.getByRole("button", { name: "データ通信工学を追加", exact: true }).click();

  await page.getByRole("tab", { name: "他学科開放", exact: true }).click();
  await expect(page.getByRole("button", { name: "データ通信工学を外す", exact: true })).toBeVisible();
  await filterButton.click();
  await expect(filters.getByRole("combobox", { name: "開講期", exact: true })).toHaveText("前期");
  await selectFilter("単位数", "1単位");
  await expect(page.getByText("条件に合う科目はありません。")).toBeVisible();
  await selectFilter("単位種別", "履修単位");
  const blocked = page.getByRole("button", { name: "構造解析学Ⅰを追加", exact: true });
  await expect(blocked).toBeDisabled();
  await filterButton.click();
  await blocked.hover();
  await expect(blocked).toHaveAccessibleDescription("「データ通信工学」と時間割が重なっています。");
  await blocked.click({ force: true });
  const notifications = page.getByRole("region", { name: "通知 (F8)", exact: true });
  await expect(notifications.getByText("追加できません", { exact: true })).toBeVisible();
  await expect(notifications.getByText("「データ通信工学」と時間割が重なっています。")).toBeVisible();
  await expect(page.getByRole("progressbar", { name: "選択合計" })).toHaveAttribute("value", "2");

  await page.getByRole("button", { name: "データ通信工学を選択から外す", exact: true }).click();
  await expect(blocked).toBeEnabled();
  await filterButton.click();
  await filters.getByRole("button", { name: "絞り込みを解除" }).click();
  await filterButton.click();
  await expect(filters).toBeHidden();
  await page.getByRole("button", { name: "ネットワークプログラミングを追加", exact: true }).click();
  const blockedInSecondTerm = page.getByRole("button", { name: "メカトロニクスを追加", exact: true });
  await expect(blockedInSecondTerm).toBeDisabled();
  await expect(blockedInSecondTerm).toHaveAccessibleDescription("「ネットワークプログラミング」と時間割が重なっています。");
  await blockedInSecondTerm.focus();
  await expect(blockedInSecondTerm).toHaveAccessibleDescription("「ネットワークプログラミング」と時間割が重なっています。");
  await blockedInSecondTerm.press("Enter");
  await expect(notifications.getByText("「ネットワークプログラミング」と時間割が重なっています。")).toBeVisible();
  await expect(page.getByRole("button", { name: "ネットワークプログラミングを外す", exact: true })).toBeEnabled();
  await expect(page.getByText(/水曜.*3・4限|火曜.*5・6限/)).toHaveCount(0);
});

test("選択した科目が多くても一覧の末尾と申請フォームにページのスクロールで届く", async ({ page }) => {
  await mockSession(page, () => 1);
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto("/fifth-year-electives");
  await page.getByRole("tab", { name: "専門選択", exact: true }).click();
  const courses = [
    "線形制御", "制御工学Ⅱ", "センサー工学", "材料力学Ⅱ", "コンピュータネットワーク",
    "ロボット工学", "ネットワークプログラミング", "物理学ⅡB", "プログラミング演習Ⅱ",
  ];
  for (const course of courses) {
    await page.getByRole("button", { name: `${course}を追加`, exact: true }).click();
  }

  const summary = page.locator("#selected-credits");
  const selectedList = summary.getByRole("list");
  await expect(selectedList.getByRole("listitem")).toHaveCount(courses.length);
  expect(await selectedList.evaluate((list) => list.scrollHeight - list.clientHeight)).toBeLessThanOrEqual(1);

  const form = summary.getByRole("link", { name: /受講申請フォーム/ });
  await form.scrollIntoViewIfNeeded();
  await expect(form).toBeInViewport();
  await expect(summary.getByRole("button", { name: "プログラミング演習Ⅱを選択から外す" })).toBeInViewport();
});

test("スマートフォンでシラバスの年度と授業の概要を表示する", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockSession(page, () => 1);
  await page.goto("/fifth-year-electives");
  const trigger = page.getByRole("button", { name: "経済学の詳細" });
  await trigger.click();
  await expect(trigger).toHaveAttribute("aria-expanded", "true");
  const details = page.locator("#details-14-0098");
  await expect(details.getByText(/令和8年度/)).toBeVisible();
  await expect(details.getByText(/経済政策/)).toBeVisible();
  await expect(details.getByText("50%", { exact: true })).toBeVisible();
  await expect(details.getByRole("link", { name: /公式シラバス/ })).toHaveAttribute("href", /school_id=16.*subject_id=0098/);
  await trigger.click();
  await expect(details).toBeHidden();
  await expect(trigger).toBeFocused();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test("未ログイン時とポリシー未同意時は既存のフローに案内する", async ({ browser }) => {
  const loggedOut = await browser.newPage();
  await mockSession(loggedOut, () => null);
  await loggedOut.goto("/fifth-year-electives");
  await expect(loggedOut).toHaveURL(/\/login\?next=%2Ffifth-year-electives$/);
  await loggedOut.close();

  const pending = await browser.newPage();
  await mockSession(pending, () => 1, false);
  await pending.goto("/fifth-year-electives");
  await expect(pending).toHaveURL(/\/consent\?next=%2Ffifth-year-electives$/);
  await pending.close();
});

test("保存を待たずに単位数を更新し、失敗した選択をまとめて再試行する", async ({ page }) => {
  const database = new Map<number, StoredPlan>();
  const mock = await mockSession(page, () => 1, true, database);
  let release: (ok: boolean) => void = () => undefined;
  const firstWrite = new Promise<boolean>((resolve) => { release = resolve; });
  mock.beforeSave = () => firstWrite;
  await page.goto("/fifth-year-electives");
  await page.getByRole("button", { name: "経済学を第1希望にする" }).click();
  await page.getByRole("button", { name: "中国語を第1希望にする" }).click();
  await expect(page.getByRole("progressbar", { name: "選択合計" })).toHaveAttribute("value", "3");
  await expect(page.getByText("保存中…")).toBeVisible();
  expect(database.size).toBe(0);
  release(false);
  await expect(page.getByRole("alert")).toContainText("選択内容を保存できませんでした。");

  mock.beforeSave = async () => true;
  await page.getByRole("button", { name: "再試行" }).click();
  await expect(page.getByRole("alert")).toBeHidden();
  await expect.poll(() => JSON.parse(database.get(1)?.selection ?? "{}").preferences?.["general-2"]?.[0]).toBe("14-0102");
  await expect(page.getByText("保存中…")).toBeHidden();

  // A newer edit from another device wins until this page reloads it.
  database.set(1, { ...empty, revision: 2 });
  await page.getByRole("button", { name: "哲学を第2希望にする" }).click();
  await expect(page.getByRole("alert")).toContainText("別の画面で選択内容が更新されました。");
  await page.getByRole("button", { name: "最新の選択を読み込む" }).click();
  await expect(page.getByRole("progressbar", { name: "選択合計" })).toHaveAttribute("value", "0");
});
