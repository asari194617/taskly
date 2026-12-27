import { expect, test, type Page } from "@playwright/test";

test.use({ serviceWorkers: "block" });
async function mockCompletionAPI(page: Page, hasElectivePlan = false) {
  const state = {
    tasks: [
      {
        id: 1,
        title: "橋渡し課題A",
        subject_id: 1,
        deadline: "2099-01-01",
        is_completed: false,
      },
      {
        id: 2,
        title: "橋渡し課題B",
        subject_id: 1,
        deadline: "2099-01-01",
        is_completed: false,
      },
    ],
    reads: 0,
    writes: 0,
    queries: [] as string[],
    holdNextRead: false,
    holdWrite: false,
    failNextRead: false,
    releaseRead: undefined as (() => void) | undefined,
    releaseWrite: undefined as (() => void) | undefined,
  };
  if (hasElectivePlan) {
    state.tasks[0] = { ...state.tasks[0], title: "制御系の設計レポート", subject_id: 2 };
    state.tasks[1] = { ...state.tasks[1], title: "ネットワーク演習の提出", subject_id: 3 };
    state.tasks.push({ id: 3, title: "卒業研究の進捗報告", subject_id: 4, deadline: "2099-01-01", is_completed: true });
  }
  await page.addInitScript(() => localStorage.setItem("display_lang", "ja"));
  await page.route("http://localhost:3063/**", async (route) => {
    const headers = {
      "Access-Control-Allow-Origin": `http://localhost:${process.env.PLAYWRIGHT_PORT || "4321"}`,
      "Access-Control-Allow-Credentials": "true",
      "Access-Control-Allow-Headers": "Content-Type, X-Client-Platform",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    };
    if (route.request().method() === "OPTIONS")
      return route.fulfill({ status: 204, headers });
    const respond = (data: unknown, status = 200) =>
      route.fulfill({
        status,
        headers,
        contentType: "application/json",
        body: JSON.stringify(data),
      });
    if (new URL(route.request().url()).pathname === "/academic/links") {
      return respond({ subjects: [3], courses: [] });
    }
    const { query, variables = {} } = route.request().postDataJSON();
    if (query.includes("me{"))
      return respond({
        data: {
          me: {
            id: 1,
            email: "sync@example.test",
            display_name: "Sync Test",
            is_agreed_policies: true,
            is_admin: false,
            is_manager: false,
          },
        },
      });
    if (query.includes("subjects{"))
      return respond({
        data: { subjects: [
          { id: 1, name_ja: "検証科目", name_en: "Test" },
          { id: 2, name_ja: "制御工学Ⅱ" },
          { id: 3, name_ja: "ネットワークプログラミング" },
          { id: 4, name_ja: "卒業研究" },
        ] },
      });
    if (query.includes("taskCompletionDefaults"))
      return respond({ data: { taskCompletionDefaults: [] } });
    if (query.includes("tasks(")) {
      state.reads++;
      state.queries.push(variables.q || "");
      if (state.failNextRead) {
        state.failNextRead = false;
        return respond({ errors: [{ message: "temporary offline" }] }, 503);
      }
      const snapshot = structuredClone(
        state.tasks.filter(
          (task) => (!variables.q || task.title.includes(variables.q))
            && (!variables.subject_id || task.subject_id === variables.subject_id)
            && (!hasElectivePlan || !variables.enrolled_electives_only || task.subject_id !== 3),
        ),
      );
      if (state.holdNextRead) {
        state.holdNextRead = false;
        await new Promise<void>((resolve) => {
          state.releaseRead = resolve;
        });
      }
      try {
        return await respond({
          data: { tasks: { items: snapshot, next_cursor: null } },
        });
      } catch {
        return;
      }
    }
    if (query.includes("completeTask(")) {
      state.writes++;
      if (state.holdWrite)
        await new Promise<void>((resolve) => {
          state.releaseWrite = resolve;
        });
      state.tasks.find((task) => task.id === variables.id)!.is_completed =
        !query.includes("uncompleteTask(");
      return respond({
        data: query.includes("uncompleteTask(")
          ? { uncompleteTask: true }
          : { completeTask: true },
      });
    }
    throw new Error(`Unexpected mock operation ${query}`);
  });
  await page.clock.install(hasElectivePlan ? { time: new Date("2027-10-05T00:00:00Z") } : undefined);
  if (hasElectivePlan) {
    for (const task of state.tasks) task.deadline = "2027-10-05";
  }
  await page.goto("/home");
  await expect(
    page.getByRole("checkbox", { name: state.tasks[0].title + ": 完了", exact: true }),
  ).toBeVisible();
  return state;
}
const focus = (page: Page) =>
  page.evaluate(() => window.dispatchEvent(new Event("focus")));

test("他サービスの完了変更をフォーカスと30秒更新で反映し、検索・絞り込み・入力中フォームを維持する", async ({
  page,
}) => {
  const api = await mockCompletionAPI(page);
  const search = page.getByRole("textbox", { name: "課題を検索" });
  await search.fill("橋渡し");
  await page.clock.fastForward(501);
  await expect.poll(() => api.queries.at(-1)).toBe("橋渡し");
  const incomplete = page.getByRole("button", { name: "未完了", exact: true });
  await incomplete.click();
  api.tasks[0].is_completed = true;
  await focus(page);
  await expect(
    page.getByRole("checkbox", { name: "橋渡し課題A: 完了", exact: true }),
  ).toHaveCount(0);
  await expect(search).toHaveValue("橋渡し");
  await expect(incomplete).toHaveAttribute("aria-pressed", "true");
  api.tasks[0].is_completed = false;
  await page.clock.fastForward(30_000);
  await expect(
    page.getByRole("checkbox", { name: "橋渡し課題A: 完了", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "新規作成", exact: true })
    .first()
    .click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("タイトル").fill("保存前の入力");
  api.tasks[1].is_completed = true;
  await focus(page);
  await expect(dialog.getByLabel("タイトル")).toHaveValue("保存前の入力");
  await page.keyboard.press("Escape");
  await expect(dialog).not.toBeVisible();
  await expect(
    page.getByRole("checkbox", { name: "橋渡し課題B: 完了", exact: true }),
  ).toHaveCount(0);
  const beforeFailure = api.reads;
  api.failNextRead = true;
  await focus(page);
  await expect.poll(() => api.reads).toBe(beforeFailure + 1);
  await expect(search).toHaveValue("橋渡し");
  await expect(
    page.getByRole("checkbox", { name: "橋渡し課題A: 完了", exact: true }),
  ).toBeVisible();
  const beforeHidden = api.reads;
  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => "hidden",
    });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  api.tasks[0].is_completed = true;
  await focus(page);
  await page.clock.fastForward(60_000);
  expect(api.reads).toBe(beforeHidden);
  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => "visible",
    });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expect(
    page.getByRole("checkbox", { name: "橋渡し課題A: 完了", exact: true }),
  ).toHaveCount(0);
  await expect(incomplete).toHaveAttribute("aria-pressed", "true");
});

test("取り消し期間と送信待ちの完了状態を古い一覧取得で巻き戻さない", async ({
  page,
}) => {
  const api = await mockCompletionAPI(page),
    checkbox = page.getByRole("checkbox", {
      name: "橋渡し課題A: 完了",
      exact: true,
    });
  await checkbox.click();
  await expect(checkbox).toBeChecked();
  const beforeUndo = api.reads;
  await focus(page);
  await page.clock.fastForward(1_000);
  expect(api.reads).toBe(beforeUndo);
  await checkbox.click();
  await expect(checkbox).not.toBeChecked();
  await expect.poll(() => api.reads).toBeGreaterThan(beforeUndo);
  expect(api.writes).toBe(0);
  api.holdNextRead = true;
  const beforeStale = api.reads;
  await expect.poll(async () => {
    await focus(page);
    return api.reads;
  }).toBe(beforeStale + 1);
  api.holdWrite = true;
  await checkbox.click();
  await expect(checkbox).toBeChecked();
  await page.clock.fastForward(3_000);
  await expect.poll(() => api.writes).toBe(1);
  const whileWriting = api.reads;
  await focus(page);
  await page.clock.fastForward(30_000);
  expect(api.reads).toBe(whileWriting);
  await expect(checkbox).toBeChecked();
  api.releaseWrite!();
  await expect.poll(() => api.reads).toBeGreaterThan(whileWriting);
  await expect(checkbox).toBeChecked();
  api.releaseRead!();
  await page.clock.fastForward(1);
  await expect(checkbox).toBeChecked();
});

test("受講中の選択科目で初期表示を絞り込み、完了状態とは別に切り替えられる", async ({ page }) => {
  await mockCompletionAPI(page, true);
  const filter = page.getByRole("button", { name: "受講中の選択科目のみ" });
  const unselected = page.getByText("ネットワーク演習の提出", { exact: true });
  await expect(filter).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText("卒業研究の進捗報告", { exact: true })).toBeVisible();
  await expect(unselected).toHaveCount(0);

  await page.getByRole("button", { name: "完了済み", exact: true }).click();
  await expect(filter).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText("制御系の設計レポート", { exact: true })).toHaveCount(0);

  await filter.click();
  await expect(filter).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByRole("button", { name: "完了済み", exact: true })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "完了済み", exact: true }).click();
  await expect(unselected).toBeVisible();
});

test("時間割から指定された教科の課題を、期限後も表示する", async ({ page }) => {
  const api = await mockCompletionAPI(page, true);
  api.tasks[1].deadline = "2027-10-04";
  await page.goto("/home?subject_id=3");
  await expect(page.getByText("ネットワーク演習の提出", { exact: true })).toBeVisible();
  await expect(page.getByText("卒業研究の進捗報告", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "ネットワークプログラミングの時間割" })).toHaveAttribute("href", "/timetable?subject=3");

  await page.getByRole("button", { name: /ネットワークプログラミング.*教科の絞り込みを解除/ }).click();
  await expect(page).toHaveURL(/\/home$/);
  await expect(page.getByText("卒業研究の進捗報告", { exact: true })).toBeVisible();
  await expect(page.getByText("ネットワーク演習の提出", { exact: true })).toHaveCount(0);
});
