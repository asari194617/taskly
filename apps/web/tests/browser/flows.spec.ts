import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { basename } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { contrastRatio, textContrast } from "./text-contrast";

// Mocked API requests must stay visible to Playwright, including in WebKit.
test.use({ serviceWorkers: "block" });

async function changeBrowserLanguages(page: Page, languages: string[]) {
  await page.evaluate((preferred) => {
    Object.defineProperty(navigator, "languages", { configurable: true, value: preferred });
    window.dispatchEvent(new Event("languagechange"));
  }, languages);
}

const corsHeaders = {
  "Access-Control-Allow-Origin": `http://localhost:${process.env.PLAYWRIGHT_PORT || "4321"}`,
  "Access-Control-Allow-Credentials": "true",
  "Access-Control-Allow-Headers": "Content-Type, X-Client-Platform, X-Amz-Meta-Owner-Id",
  "Access-Control-Allow-Methods": "GET, POST, PUT, OPTIONS",
};

type Task = {
  id: number;
  title: string;
  subject_id: number;
  deadline: string;
  deadline_since?: string;
  deadline_until?: string;
  description?: string;
  image_keys?: string[];
  image_urls?: string[];
  is_completed: boolean;
  is_completion_disabled?: boolean;
  type?: string;
};

async function mockApi(page: Page, options: { admin?: boolean; failFirstSearch?: boolean; authenticated?: boolean; agreedPolicies?: boolean; policyNotice?: string; meDelayMs?: number; failRestore?: boolean } = {}) {
  let authenticated = !!options.authenticated;
  let nextId = 2;
  let searchFailures = options.failFirstSearch ? 1 : 0;
  const tasks: Task[] = [];
  const users = [
    { id: 2, email: "deleted@example.test", display_name: "Deleted User", roles: [], is_blocked: true, is_deleted: true },
    { id: 3, email: "active@example.test", display_name: "Active User", roles: [], is_blocked: false, is_deleted: false },
  ];
  const notificationSettings = { email_enabled: true, types: { TASK: true, TASK_MORNING: true, TASK_EVENING: true, DAYSHIFT: true } as Record<string, boolean> };
  const notificationDevices: Array<{ id: number; platform: string; name: string; is_enabled: boolean; updated_at: string }> = [];
  const notificationChanges: Array<Record<string, unknown>> = [];
  let failNotificationLoad = false;
  let failNotificationChange = false;
  let nextNotificationChange: { started: () => void; result: Promise<boolean> } | undefined;
  function holdNextNotificationChange() {
    let started!: () => void;
    let finish!: (success: boolean) => void;
    const requestStarted = new Promise<void>((resolve) => { started = resolve; });
    const result = new Promise<boolean>((resolve) => { finish = resolve; });
    nextNotificationChange = { started, result };
    return { requestStarted, finish };
  }
  const restoredIds: number[] = [];
  const completionDefaults = Object.fromEntries(["ONLINE", "FACE_TO_FACE", "QUIZ", "PRESENTATION", "SELF_STUDY", "OTHER"].map((type) => [type, type === "QUIZ"]));
  const uploadedKeys: string[] = [];
  let presignCount = 0;
  let imageStatus: "ready" | "processing" = "ready";
  const subjects = [{ id: 1, name_ja: "数学", name_en: "Math", created_at: "2026-01-01T00:00:00Z", expires_at: null }];
  await page.route("https://r2.example.test/**", async (route) => {
    if (route.request().method() === "PUT") uploadedKeys.push(route.request().url());
    return route.fulfill({ status: 200, headers: corsHeaders, body: "" });
  });
  await page.route("http://localhost:3063/**", async (route) => {
    const url = new URL(route.request().url());
    const respond = (body: unknown, status = 200) => route.fulfill({ status, headers: corsHeaders, contentType: "application/json", body: JSON.stringify(body) });
    if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers: corsHeaders });
    if (url.pathname === "/auth/oauth/start") {
      authenticated = true;
      return route.fulfill({ status: 302, headers: { Location: `http://localhost:${process.env.PLAYWRIGHT_PORT || "4321"}/home` }, body: "" });
    }
    if (url.pathname === "/task-images/presign") {
      presignCount += 1;
      const suffix = String(presignCount).padStart(12, "0");
      return respond({
        key: `task-images/1/550e8400-e29b-41d4-a716-${suffix}`,
        upload_url: `https://r2.example.test/signed-upload-${presignCount}`,
        optimization_required: true,
        headers: { "Content-Type": "image/png", "X-Amz-Meta-Owner-Id": "1" },
      });
    }
    if (url.pathname === "/task-images/status") return respond({ status: imageStatus });
    if (url.pathname !== "/graphql") return respond({ error: "unexpected API path" }, 404);
    const { query, variables = {} } = route.request().postDataJSON();
    if (query.includes("me{")) {
      if (options.meDelayMs) {
        await new Promise((resolve) => setTimeout(resolve, options.meDelayMs));
      }
      if (!authenticated) return respond({ errors: [{ message: "unauthorized" }] }, 401);
      return respond({ data: { me: { id: 1, email: "browser@example.test", display_name: "Browser Tester", is_agreed_policies: options.agreedPolicies ?? true, policy_notice_effective_at: options.policyNotice, is_admin: !!options.admin, is_manager: false } } });
    }
    if (query.includes("adminUsersPaginated")) {
      const { p = 1, ps = users.length } = variables;
      const items = users.slice((p - 1) * ps, p * ps);
      return respond({ data: { adminUsersPaginated: { items, total: users.length } } });
    }
    if (query.includes("adminUserReports")) return respond({ data: { adminUserReports: [] } });
    if (query.includes("adminUserNotificationSettings")) {
      if (failNotificationLoad) return respond({ errors: [{ message: "load failed" }] }, 503);
      return respond({ data: {
        adminUserNotificationSettings: { email_enabled: notificationSettings.email_enabled, webpush_enabled: notificationDevices.some((device) => device.platform === "WEBPUSH" && device.is_enabled) },
        adminUserNotificationTypePrefs: notificationSettings.types,
        adminUserDevices: notificationDevices,
      } });
    }
    if (query.includes("adminUserSetNotificationSettings") || query.includes("adminUserSetNotificationTypePref") || query.includes("adminUserUpdateDevice") || query.includes("adminUserDeleteDevice")) {
      const held = nextNotificationChange;
      if (held) {
        nextNotificationChange = undefined;
        held.started();
        if (!(await held.result)) return respond({ errors: [{ message: "change failed" }] }, 503);
      }
      if (failNotificationChange) return respond({ errors: [{ message: "change failed" }] }, 503);
      notificationChanges.push(variables);
      if (query.includes("adminUserSetNotificationSettings")) {
        if (typeof variables.em === "boolean") notificationSettings.email_enabled = variables.em;
        if (typeof variables.wp === "boolean") notificationDevices.filter((device) => device.platform === "WEBPUSH").forEach((device) => { device.is_enabled = variables.wp; });
        return respond({ data: { adminUserSetNotificationSettings: true } });
      }
      if (query.includes("adminUserSetNotificationTypePref")) {
        notificationSettings.types[variables.tp] = variables.en;
        return respond({ data: { adminUserSetNotificationTypePref: true } });
      }
      if (query.includes("adminUserUpdateDevice")) {
        notificationDevices.find((device) => device.id === variables.id)!.is_enabled = variables.en;
        return respond({ data: { adminUserUpdateDevice: true } });
      }
      notificationDevices.splice(notificationDevices.findIndex((device) => device.id === variables.id), 1);
      return respond({ data: { adminUserDeleteDevice: true } });
    }
    if (query.includes("adminUserRestore")) {
      restoredIds.push(variables.id);
      if (options.failRestore) return respond({ errors: [{ message: "auth service synchronization pending" }] }, 400);
      users.find((user) => user.id === variables.id)!.is_deleted = false;
      return respond({ data: { adminUserRestore: true } });
    }
    if (query.includes("taskCompletionDefaults")) return respond({ data: { taskCompletionDefaults: Object.entries(completionDefaults).map(([type, disabled]) => ({ type, is_completion_disabled: disabled })) } });
    if (query.includes("adminSetTaskCompletionDefault")) {
      completionDefaults[variables.type] = variables.disabled;
      return respond({ data: { adminSetTaskCompletionDefault: true } });
    }
    if (query.includes("adminSubjectCreate")) {
      const subject = { id: 2, name_ja: variables.ja, name_en: variables.en || null, created_at: "2026-01-01T00:00:00Z", expires_at: null };
      subjects.push(subject);
      return respond({ data: { adminSubjectCreate: subject } });
    }
    if (query.includes("adminSubjects")) return respond({ data: { adminSubjects: subjects } });
    if (query.includes("subjects{")) return respond({ data: { subjects } });
    if (query.includes("createTask(")) {
      const task = { id: nextId++, title: variables.title, subject_id: variables.subject_id, deadline: variables.deadline, deadline_since: variables.deadline_since, deadline_until: variables.deadline_until, description: variables.description, type: variables.type || "OTHER", is_completion_disabled: variables.completionDisabled ?? completionDefaults[variables.type || "OTHER"], image_keys: variables.image_keys || [], image_urls: (variables.image_keys || []).map((key: string) => `https://r2.example.test/view/${key}`), is_completed: false };
      tasks.push(task);
      return respond({ data: { createTask: task } });
    }
    if (query.includes("updateTask(")) {
      const task = tasks.find((item) => item.id === variables.id)!;
      Object.assign(task, { is_completion_disabled: variables.completionDisabled ?? task.is_completion_disabled, title: variables.title, subject_id: variables.subject_id || task.subject_id, type: variables.type || task.type, image_keys: variables.image_keys ?? task.image_keys, image_urls: (variables.image_keys ?? task.image_keys ?? []).map((key: string) => `https://r2.example.test/view/${key}`) });
      if (task.is_completion_disabled) task.is_completed = false;
      return respond({ data: { updateTask: task } });
    }
    if (query.includes("uncompleteTask(")) {
      tasks.find((item) => item.id === variables.id)!.is_completed = false;
      return respond({ data: { uncompleteTask: true } });
    }
    if (query.includes("completeTask(")) {
      tasks.find((item) => item.id === variables.id)!.is_completed = true;
      return respond({ data: { completeTask: true } });
    }
    if (query.includes("tasks(")) {
      if (searchFailures-- > 0) return respond({ errors: [{ message: "temporary outage" }] }, 503);
      const matches = tasks.filter((item) => !variables.q || item.title.includes(variables.q));
      return respond({ data: { tasks: { items: matches, next_cursor: null } } });
    }
    throw new Error(`Unmocked GraphQL operation: ${query}`);
  });
  return { tasks, subjects, uploadedKeys, users, restoredIds, notificationSettings, notificationDevices, notificationChanges, holdNextNotificationChange, setFailNotificationLoad: (fail: boolean) => { failNotificationLoad = fail; }, setFailNotificationChange: (fail: boolean) => { failNotificationChange = fail; }, setImageStatus: (status: "ready" | "processing") => { imageStatus = status; } };
}

async function showOctober2099(page: Page) {
  await page.getByRole("combobox", { name: "年を選択" }).click();
  await page.getByRole("option", { name: "2099", exact: true }).click();
  await page.getByRole("combobox", { name: "月を選択" }).click();
  await page.getByRole("option", { name: "10月", exact: true }).click();
}

async function login(page: Page) {
  await page.goto("/login");
  await expect(page).toHaveURL(/\/home$/);
  await expect(page.locator("#app")).toHaveAttribute("data-ready", "true");
}

test("ログイン後に課題を作成・編集・完了し、検索できる", async ({ page }) => {
  const api = await mockApi(page);
  api.subjects.push({ ...api.subjects[0], id: 2, name_ja: "英語", name_en: "English" });
  await login(page);
  await page.getByRole("button", { name: "新規作成" }).first().click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("タイトル").fill("ブラウザテスト課題");
  const subject = dialog.getByLabel("サブジェクト", { exact: true });
  await subject.press("Enter");
  const search = page.getByRole("combobox", { name: "サブジェクトを検索" });
  await expect(search).toBeFocused();
  await expect(search).toHaveCSS("outline-style", "solid");
  await expect(page.getByRole("option", { name: "英語" })).toBeVisible();
  await page.keyboard.insertText("学");
  await expect(page.getByRole("option", { name: "英語" })).toBeHidden();
  await expect(page.getByRole("option", { name: "数学", selected: true })).toHaveCSS("outline-style", "solid");
  await page.keyboard.press("Enter");
  await expect(subject).toHaveText("数学");
  await expect(subject).toBeFocused();
  const deadlineTrigger = dialog.getByRole("button", { name: "期限", exact: true });
  const typeBefore = await dialog.getByLabel("タイプ", { exact: true }).boundingBox();
  const deadline = page.getByRole("dialog", { name: "期限", exact: true });
  await deadlineTrigger.press("Enter");
  await expect(deadline).toBeVisible();
  await expect(deadlineTrigger).toHaveAttribute("aria-expanded", "true");
  const calendar = await deadline.getByRole("grid").boundingBox();
  const periods = await deadline.getByRole("button", { name: "1コマ", exact: true }).boundingBox();
  expect(calendar!.x + calendar!.width).toBeLessThan(periods!.x);
  expect(periods!.y).toBeLessThan(calendar!.y + calendar!.height);
  const typeWhileOpen = await dialog.getByLabel("タイプ", { exact: true }).boundingBox();
  expect(typeWhileOpen!.y).toBeCloseTo(typeBefore!.y, 0);

  const month = deadline.getByRole("combobox", { name: "月を選択" });
  await month.press("Enter");
  await expect(page.getByRole("listbox")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("listbox")).toBeHidden();
  await expect(deadline).toBeVisible();
  await expect(month).toBeFocused();

  await deadline.getByRole("button", { name: /^今日、/ }).click();
  await page.keyboard.press("Escape");
  await expect(deadline).toBeHidden();
  await expect(dialog).toBeVisible();
  await expect(deadlineTrigger).toBeFocused();
  await expect(deadlineTrigger).toHaveText("日付を選択");

  await deadlineTrigger.click();
  await showOctober2099(page);
  await deadline.getByRole("button", { name: /2099年10月16日/ }).click();
  await deadline.getByRole("button", { name: "1コマ", exact: true }).click();
  await deadline.getByRole("combobox", { name: "コマ", exact: true }).click();
  await page.getByRole("option", { name: "3限", exact: true }).click();
  await deadline.getByRole("button", { name: "適用" }).click();
  await expect(deadlineTrigger).toBeFocused();
  await expect(deadlineTrigger).toContainText("3限まで");
  await dialog.getByRole("button", { name: "作成" }).click();
  await expect(page.getByText("ブラウザテスト課題")).toBeVisible();
  await expect.poll(() => api.tasks.length).toBe(1);
  expect(api.tasks[0]).toMatchObject({ deadline: "2099-10-16", deadline_since: "P3", deadline_until: "P3" });

  await page.getByRole("button", { name: "アクション" }).click();
  await page.getByRole("button", { name: "編集" }).press("Enter");
  await expect(page.getByLabel("タイトル").last()).toBeFocused();
  await page.getByLabel("タイトル").last().fill("編集済み課題");
  await page.getByRole("button", { name: "保存" }).click();
  await expect(page.getByText("編集済み課題")).toBeVisible();
  await expect.poll(() => api.tasks[0].title).toBe("編集済み課題");

  await page.getByRole("checkbox", { name: "編集済み課題: 完了" }).click();
  await expect.poll(() => api.tasks[0].is_completed, { timeout: 6_000 }).toBe(true);
  await page.getByRole("textbox", { name: "課題を検索" }).fill("編集済み");
  await expect(page.getByText("編集済み課題")).toBeVisible();
  await page.getByRole("textbox", { name: "課題を検索" }).fill("存在しない課題");
  await expect(page.getByText("検索結果がありません")).toBeVisible();
  await expect(page.getByRole("textbox", { name: "課題を検索" })).toBeFocused();
  await page.keyboard.type("abc");
  await expect(page.getByRole("textbox", { name: "課題を検索" })).toHaveValue("存在しない課題abc");
});

test("課題の検索結果の件数と該当なしをフォーカスを動かさず通知する", async ({ page }) => {
  const api = await mockApi(page, { authenticated: true });
  api.tasks.push(
    { id: 1, title: "数学の課題", subject_id: 1, deadline: "", is_completed: false },
    { id: 2, title: "英語の課題", subject_id: 1, deadline: "", is_completed: false },
  );
  await page.goto("/home");
  const input = page.getByRole("textbox", { name: "課題を検索" });
  const status = page.getByRole("status").filter({ hasText: "表示中の課題" });
  await expect(status).toHaveText("表示中の課題 2 件");
  await input.fill("数学");
  await expect(status).toHaveText("表示中の課題 1 件");
  await expect(input).toBeFocused();
  await page.setViewportSize({ width: 320, height: 640 });
  await input.fill("zzz");
  await expect(status).toHaveText("表示中の課題 0 件");
  await expect(input).toBeFocused();
  await changeBrowserLanguages(page, ["en"]);
  await page.getByRole("textbox", { name: "Search tasks" }).fill("英語");
  await expect(page.getByRole("status")).toHaveText("Tasks shown 1 item");
});

test("文字キーのみでは課題一覧のショートカットを実行しない", async ({ page }) => {
  await mockApi(page, { authenticated: true });
  await page.goto("/home");
  await page.getByRole("button", { name: "未完了", exact: true }).focus();
  await page.keyboard.press("?");
  await page.keyboard.type("gn");
  await expect(page.getByText("ショートカット", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.keyboard.press("Control+/");
  await expect(page.getByText("ショートカット", { exact: true })).toBeVisible();
  await page.keyboard.press("Control+Enter");
  const dialog = page.getByRole("dialog", { name: "新規課題の作成" });
  await expect(dialog).toBeVisible();
  await dialog.locator('[data-slot="dialog-close"]').press("Enter");
  await expect(page.getByRole("button", { name: "未完了", exact: true })).toBeFocused();
  const create = page.getByRole("button", { name: "新規作成", exact: true }).first();
  await create.press("Enter");
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(create).toBeFocused();
});

test("幅320pxでも長い課題名がカード内に収まり、アクションを開ける", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 450 });
  const api = await mockApi(page, { authenticated: true });
  const title = "ComputationalFluidDynamicsLaboratoryReport2026";
  api.tasks.push({ id: 1, title, subject_id: 1, deadline: "2099-12-01", is_completed: false });
  await page.goto("/home");
  await expect(page.getByText(title)).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  const actions = page.getByRole("button", { name: "アクション" });
  const bounds = await actions.boundingBox();
  expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(320);
  await actions.click();
  await expect(page.getByRole("button", { name: "編集" })).toBeVisible();
});

test("空白の通報理由には対象欄を示すエラーを表示する", async ({ page }) => {
  const api = await mockApi(page, { authenticated: true });
  api.tasks.push({ id: 1, title: "通報対象", subject_id: 1, deadline: "2099-12-01", is_completed: false });
  await page.goto("/home");
  await page.getByRole("button", { name: "アクション" }).click();
  await page.getByRole("button", { name: "通報する" }).click();
  const dialog = page.getByRole("dialog", { name: "通報する" });
  const reason = dialog.getByLabel("通報理由");
  await reason.fill("  ");
  await dialog.getByRole("button", { name: "通報する" }).click();
  await expect(dialog.getByRole("alert")).toHaveText("通報理由を入力してください");
  await expect(reason).toHaveAccessibleDescription("通報理由を入力してください");
  await expect(reason).toBeFocused();
  await reason.fill("スパム");
  await expect(dialog.getByRole("alert")).toHaveCount(0);
});

test("通報を取りやめると対象課題のアクションにフォーカスが戻る", async ({ page }) => {
  const api = await mockApi(page, { authenticated: true });
  for (let id = 1; id <= 6; id++) {
    api.tasks.push({ id, title: `課題${id}`, subject_id: 1, deadline: "", is_completed: false });
  }
  await page.goto("/home");
  const actions = page.getByRole("button", { name: "アクション" }).nth(5);
  const dialog = page.getByRole("dialog", { name: "通報する" });
  for (const useEscape of [true, false]) {
    await actions.press("Enter");
    await page.getByRole("button", { name: "通報する" }).press("Enter");
    await expect(dialog.getByLabel("通報理由")).toBeFocused();
    if (useEscape) await page.keyboard.press("Escape");
    else await dialog.locator('[data-slot="dialog-close"]').press("Enter");
    await expect(dialog).toBeHidden();
    await expect(actions).toBeFocused();
  }
});

test("高さが低いPC画面でも期限パネル内をスクロールして適用できる", async ({ page }) => {
  await page.setViewportSize({ width: 768, height: 430 });
  await mockApi(page, { authenticated: true });
  await page.goto("/home");
  await page.getByRole("button", { name: "新規作成" }).first().click();
  const form = page.getByRole("dialog", { name: "新規課題の作成" });
  const trigger = form.getByRole("button", { name: "期限", exact: true });
  await trigger.click();
  const deadline = page.getByRole("dialog", { name: "期限", exact: true });
  await expect(deadline).toBeInViewport({ ratio: 1 });
  await deadline.getByRole("button", { name: /^今日、/ }).click();
  await deadline.evaluate((panel) => { panel.scrollTop = 0; });
  await deadline.hover();
  await page.mouse.wheel(0, 500);
  await expect.poll(() => deadline.evaluate((panel) => panel.scrollTop)).toBeGreaterThan(0);
  const apply = deadline.getByRole("button", { name: "適用" });
  await expect(apply).toBeInViewport();
  await apply.click();
  await expect(deadline).toBeHidden();
  await expect(trigger).toBeFocused();
});

test("課題作成時に画像をR2へ直接アップロードする", async ({ page }) => {
  const api = await mockApi(page, { authenticated: true });
  await page.goto("/home");
  await page.getByRole("button", { name: "新規作成" }).first().click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("タイトル").fill("画像つき課題");
  await dialog.getByLabel("サブジェクト", { exact: true }).click();
  await page.getByRole("option", { name: "数学" }).click();
  await dialog.getByLabel("期限", { exact: true }).click();
  const deadline = page.getByRole("dialog", { name: "期限", exact: true });
  await deadline.getByRole("button", { name: /^今日、/ }).click();
  await deadline.getByRole("button", { name: "適用" }).click();
  await dialog.locator('input[type="file"]').setInputFiles({
    name: "proof.png",
    mimeType: "image/png",
    buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47]),
  });
  await dialog.getByRole("button", { name: "作成" }).click();

  await expect(page.getByText("画像つき課題")).toBeVisible();
  await expect.poll(() => api.uploadedKeys.length).toBe(1);
  await expect.poll(() => api.tasks[0].image_keys?.[0]).toContain("550e8400");
});

test("画像のドロップ領域はファイルのドラッグ中に強調され、離脱・ドロップで元に戻る", async ({ page }) => {
  await mockApi(page, { authenticated: true });
  await page.goto("/home");
  await page.getByRole("button", { name: "新規作成" }).first().click();
  const dropzone = page.getByRole("dialog").locator('[data-testid$="-image-dropzone"]');
  await page.getByRole("dialog").locator("textarea").press("Tab");
  await expect(page.getByRole("dialog").locator('input[type="file"]')).toBeFocused();
  await expect(dropzone).toHaveCSS("outline-width", "2px");
  await page.keyboard.press("Shift+Tab");
  await expect(dropzone).toHaveCSS("outline-style", "none");
  const initialBorder = await dropzone.evaluate((element) => getComputedStyle(element).borderColor);
  const initialBackground = await dropzone.evaluate((element) => getComputedStyle(element).backgroundColor);
  const dataTransfer = await page.evaluateHandle(() => {
    const transfer = new DataTransfer();
    transfer.items.add(new File([new Uint8Array([1])], "proof.png", { type: "image/png" }));
    return transfer;
  });
  const textTransfer = await page.evaluateHandle(() => {
    const transfer = new DataTransfer();
    transfer.setData("text/plain", "text");
    return transfer;
  });
  await dropzone.dispatchEvent("dragenter", { dataTransfer: textTransfer });
  await expect(dropzone).not.toHaveClass(/border-primary/);
  await dropzone.dispatchEvent("dragleave", { dataTransfer: textTransfer });

  await dropzone.dispatchEvent("dragenter", { dataTransfer });
  await dropzone.dispatchEvent("dragover", { dataTransfer });
  await expect.poll(() => dropzone.evaluate((element) => getComputedStyle(element).borderColor)).not.toBe(initialBorder);
  await expect.poll(() => dropzone.evaluate((element) => getComputedStyle(element).backgroundColor)).not.toBe(initialBackground);
  await expect(dropzone.locator("svg")).toHaveClass(/text-primary/);
  // Moving across the icon and text must keep the outer dropzone highlighted.
  const child = dropzone.locator("span").first();
  await child.dispatchEvent("dragenter", { dataTransfer });
  await dropzone.dispatchEvent("dragleave", { dataTransfer });
  await expect(dropzone).toHaveClass(/border-primary/);
  await child.dispatchEvent("dragleave", { dataTransfer });
  await expect(dropzone).not.toHaveClass(/border-primary/);
  await expect(dropzone).toHaveCSS("border-color", initialBorder);

  await dropzone.dispatchEvent("dragenter", { dataTransfer });
  await dropzone.dispatchEvent("drop", { dataTransfer });
  await expect(dropzone).not.toHaveClass(/border-primary/);
  await expect(page.getByRole("button", { name: /画像を削除/ })).toHaveCount(1);

  await page.getByRole("dialog").locator('input[type="file"]').setInputFiles(
    Array.from({ length: 4 }, (_, index) => ({
      name: `extra-${index}.png`, mimeType: "image/png", buffer: Buffer.from([1]),
    })),
  );
  await expect(page.getByRole("button", { name: /画像を削除/ })).toHaveCount(5);
  await dropzone.dispatchEvent("dragenter", { dataTransfer });
  await expect(dropzone).not.toHaveClass(/border-primary/);
  await dropzone.dispatchEvent("dragleave", { dataTransfer });
  await page.getByRole("button", { name: /画像を削除/ }).last().click();
  await dropzone.dispatchEvent("dragenter", { dataTransfer });
  await expect(dropzone).toHaveClass(/border-primary/);
  await dropzone.dispatchEvent("dragleave", { dataTransfer });
  await expect(dropzone).not.toHaveClass(/border-primary/);
  await dataTransfer.dispose();
  await textTransfer.dispose();
});

test("課題編集で画像を複数ドラッグ&ドロップして保存する", async ({ page }) => {
  const api = await mockApi(page, { authenticated: true });
  await page.goto("/home");
  await page.getByRole("button", { name: "新規作成" }).first().click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("タイトル").fill("編集画像テスト");
  await dialog.getByLabel("サブジェクト", { exact: true }).click();
  await page.getByRole("option", { name: "数学" }).click();
  await dialog.getByLabel("期限", { exact: true }).click();
  const deadline = page.getByRole("dialog", { name: "期限", exact: true });
  await deadline.getByRole("button", { name: /^今日、/ }).click();
  await deadline.getByRole("button", { name: "適用" }).click();
  await dialog.getByRole("button", { name: "作成" }).click();

  await page.getByRole("button", { name: "アクション" }).click();
  await page.getByRole("button", { name: "編集" }).click();
  await page.evaluate(() => {
    const target = document.querySelector('[data-testid="ed-2-image-dropzone"]');
    const transfer = new DataTransfer();
    transfer.items.add(new File([new Uint8Array([1])], "first.png", { type: "image/png" }));
    transfer.items.add(new File([new Uint8Array([2])], "second.webp", { type: "image/webp" }));
    target?.dispatchEvent(new DragEvent("drop", { bubbles: true, dataTransfer: transfer }));
  });
  await expect(page.getByRole("button", { name: /画像を削除/ })).toHaveCount(2);
  await page.getByRole("button", { name: "保存" }).click();

  await expect.poll(() => api.uploadedKeys.length).toBe(2);
  await expect.poll(() => api.tasks[0].image_keys?.length).toBe(2);
  await expect(page.getByRole("img", { name: /編集画像テスト - 画像/ })).toHaveCount(2);
});

test("課題の詳細に入力した改行を一覧表示でも保持する", async ({ page }) => {
  const api = await mockApi(page, { authenticated: true });
  await page.goto("/home");
  await expect(page.locator("#app")).toHaveAttribute("data-ready", "true");

  await page.getByRole("button", { name: "新規作成" }).first().click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("タイトル").fill("改行を含む課題");
  await dialog.getByLabel("サブジェクト", { exact: true }).click();
  await page.getByRole("option", { name: "数学" }).click();
  await dialog.getByLabel("期限", { exact: true }).click();
  const deadline = page.getByRole("dialog", { name: "期限", exact: true });
  await deadline.getByRole("button", { name: /^今日、/ }).click();
  await deadline.getByRole("button", { name: "適用" }).click();
  await dialog.getByLabel("説明 （任意）").fill("1行目\n2行目");
  await dialog.getByRole("button", { name: "作成" }).click();

  const description = page.locator("p.whitespace-pre-line", { hasText: "1行目" });
  await expect(description).toBeVisible();
  await expect(description).toHaveCSS("white-space", "pre-line");
  await expect(description).toHaveJSProperty("innerText", "1行目\n2行目");
  await expect.poll(() => api.tasks[0]?.description).toBe("1行目\n2行目");
});

test("課題検索欄と新規作成ボタンの名前を日本語・英語と両画面幅で取得できる", async ({ page }) => {
  await mockApi(page, { authenticated: true });
  await page.goto("/home");
  await expect(page.locator("#app")).toHaveAttribute("data-ready", "true");
  const toolbar = page.locator('[data-slot="input-group"]').locator("xpath=../..");

  for (const [lang, searchName, createName] of [
    ["ja", "課題を検索", "新規作成"],
    ["en", "Search tasks", "New task"],
  ] as const) {
    await changeBrowserLanguages(page, [lang]);

    for (const width of [1280, 375]) {
      await page.setViewportSize({ width, height: 800 });
      await expect(page.getByRole("textbox", { name: searchName, exact: true })).toBeVisible();
      await expect(toolbar.getByRole("button", { name: createName, exact: true })).toBeVisible();
    }
  }
});

test("完了状態フィルターをキーボードで切り替え、選択と解除を読み取れる", async ({ page }) => {
  const api = await mockApi(page);
  api.tasks.push(
    { id: 10, title: "未完了の課題", subject_id: 1, deadline: "", is_completed: false },
    { id: 11, title: "完了済みの課題", subject_id: 1, deadline: "", is_completed: true },
  );
  await login(page);

  const filters = page.getByRole("group", { name: "課題の絞り込み" });
  const incomplete = filters.getByRole("button", { name: "未完了", exact: true });
  const completed = filters.getByRole("button", { name: "完了済み", exact: true });
  await expect(filters).not.toContainText("選択中の条件をもう一度押すと、すべて表示します。");
  await expect(filters.getByRole("status")).toHaveCount(0);
  await expect(filters).not.toContainText("完了状態:");
  await expect(incomplete).toHaveAttribute("aria-pressed", "false");
  await expect(completed).toHaveAttribute("aria-pressed", "false");

  await page.getByRole("textbox", { name: "課題を検索" }).focus();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "新規作成" }).first()).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(incomplete).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(incomplete).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText("未完了の課題")).toBeVisible();
  await expect(page.getByText("完了済みの課題")).toHaveCount(0);

  await page.keyboard.press("Tab");
  await expect(completed).toBeFocused();
  await page.keyboard.press("Space");
  await expect(incomplete).toHaveAttribute("aria-pressed", "false");
  await expect(completed).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText("完了済みの課題")).toBeVisible();
  await expect(page.getByText("未完了の課題")).toHaveCount(0);

  await page.keyboard.press("Space");
  await expect(completed).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByText("未完了の課題")).toBeVisible();
  await expect(page.getByText("完了済みの課題")).toBeVisible();

  await changeBrowserLanguages(page, ["en"]);
  const englishFilters = page.getByRole("group", { name: "Task filters" });
  await expect(englishFilters.getByRole("button", { name: "Incomplete" })).toHaveAttribute("aria-pressed", "false");
  await expect(englishFilters.getByRole("button", { name: "Completed" })).toHaveAttribute("aria-pressed", "false");
  await expect(englishFilters).not.toContainText("Press the selected filter again to show all tasks.");
  await expect(englishFilters.getByRole("status")).toHaveCount(0);
  await expect(englishFilters).not.toContainText("Completion status:");
  await englishFilters.getByRole("button", { name: "Completed" }).click();
  await expect(englishFilters.getByRole("button", { name: "Completed" })).toHaveAttribute("aria-pressed", "true");
  await englishFilters.getByRole("button", { name: "Completed" }).click();
  await expect(englishFilters.getByRole("button", { name: "Completed" })).toHaveAttribute("aria-pressed", "false");
});

test("モバイルの新規作成ボタンを名前で見つけて作成画面を開ける", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockApi(page);
  await login(page);

  const timeOrigin = await page.evaluate(() => performance.timeOrigin);
  const createButton = page.getByRole("button", { name: "新規作成", exact: true });
  await expect(createButton).toBeVisible();
  await createButton.click();
  await expect(page).toHaveURL(/\/tasks\/new$/);
  await expect(page.getByRole("heading", { name: "新規課題の作成" })).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(await page.evaluate(() => performance.timeOrigin)).toBe(timeOrigin);
});

test("TOTP無効化とリカバリーコード再発行は確認後だけ実行する", async ({ page }) => {
  await mockApi(page, { authenticated: true });
  let totpDisableCalls = 0;
  let recoveryGenerateCalls = 0;
  await page.route("http://localhost:3063/graphql", async (route) => {
    const query = route.request().postDataJSON()?.query || "";
    const respond = (data: unknown) => route.fulfill({ json: { data } });
    if (query.includes("authSettings{")) {
      return respond({
        authSettings: {
          email_login_enabled: true,
          has_password: true,
          totp_enabled: true,
          passkey_count: 0,
          recovery_codes_count: 2,
        },
        myPasskeys: [],
      });
    }
    if (query.includes("totpDisable")) {
      totpDisableCalls += 1;
      return respond({ totpDisable: true });
    }
    if (query.includes("recoveryGenerate")) {
      recoveryGenerateCalls += 1;
      return respond({ recoveryGenerate: ["code-one", "code-two"] });
    }
    return route.fallback();
  });
  await page.goto("/settings/security");

  await page.getByRole("button", { name: "無効化", exact: true }).click();
  await expect(page.getByRole("alertdialog").getByText("TOTPを無効化しますか？")).toBeVisible();
  expect(totpDisableCalls).toBe(0);
  await page.getByRole("button", { name: "キャンセル" }).click();
  await expect(page.getByRole("alertdialog")).toBeHidden();
  expect(totpDisableCalls).toBe(0);

  await page.getByRole("button", { name: "無効化", exact: true }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "無効化" }).focus();
  expect(totpDisableCalls).toBe(0);
  await page.keyboard.press("Enter");
  await expect.poll(() => totpDisableCalls).toBe(1);

  await page.getByRole("button", { name: "リカバリーコードを再発行" }).click();
  await expect(page.getByRole("alertdialog").getByText("リカバリーコードを再発行しますか？")).toBeVisible();
  expect(recoveryGenerateCalls).toBe(0);
  await page.getByRole("alertdialog").getByRole("button", { name: "リカバリーコードを再発行" }).click();
  await expect.poll(() => recoveryGenerateCalls).toBe(1);
  await expect(page.getByText("code-one")).toBeVisible();
});

for (const width of [320, 390, 767, 1440]) {
  test(`課題一覧と設定項目の間を移動できる (${width}px)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    if (width === 320) {
      await page.addInitScript(() => Object.defineProperty(document, "startViewTransition", { value: undefined }));
    }
    const api = await mockApi(page, { authenticated: true });
    if (width < 768) {
      api.tasks.push(...Array.from({ length: 16 }, (_, index) => ({
        id: index + 100,
        title: `スクロール確認 ${index + 1}`,
        subject_id: 1,
        deadline: `2099-10-${String(index + 1).padStart(2, "0")}T15:00:00Z`,
        is_completed: false,
      })));
    }
    await page.goto("/home");

    const timeOrigin = await page.evaluate(() => performance.timeOrigin);
    const documentRequests: string[] = [];
    page.on("request", (request) => {
      if (request.isNavigationRequest()) documentRequests.push(request.url());
    });
    const mainNav = page.getByRole("navigation", { name: "メインナビゲーション" });
    await expect(mainNav.getByRole("link", { name: "課題一覧" })).toHaveAttribute("aria-current", "page");

    if (width < 768) {
      await expect(page.getByText("スクロール確認 1", { exact: true })).toBeVisible();
      const before = await mainNav.boundingBox();
      expect(before!.y).toBeGreaterThan(760);
      expect(before!.y + before!.height).toBeLessThanOrEqual(844);

      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(300);
      const endTask = page.getByText("スクロール確認 16", { exact: true });
      await expect(endTask).toBeInViewport();
      const after = await mainNav.boundingBox();
      expect(after!.y).toBeCloseTo(before!.y, 0);
      const endTaskBox = await endTask.boundingBox();
      expect(endTaskBox!.y + endTaskBox!.height).toBeLessThan(after!.y);
    } else {
      const desktopNav = await mainNav.boundingBox();
      expect(desktopNav!.y).toBeLessThan(120);
      expect(desktopNav!.x).toBeLessThan(30);
    }
    const moreLink = mainNav.getByRole("link", { name: "もっと見る" });
    const main = page.getByRole("main");
    await moreLink.click();
    await expect(page).toHaveURL(/\/settings$/);
    await expect(main.getByRole("heading", { name: "もっと見る" })).toBeVisible();
    await expect(moreLink).toHaveAttribute("aria-current", "page");
    await expect(main.getByRole("link", { name: /^Taskly Learn/ })).toHaveAttribute("href", "https://learn.taskly.iy0306.com/");
    await expect(main.getByRole("link", { name: /^企業ガイダンス/ })).toHaveAttribute("href", "https://nnct-corp-guidance-2026.taskly.iy0306.com/");
    await expect(page.getByRole("navigation", { name: "設定項目" })).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    if (width < 768) {
      const navBox = await mainNav.boundingBox();
      expect(navBox!.y).toBeGreaterThan(760);
    }
    await main.getByRole("link", { name: "設定", exact: true }).click();
    await expect(page).toHaveURL(/\/settings\/overview$/);
    await expect(main.getByRole("heading", { name: "設定", exact: true })).toBeVisible();
    await expect(moreLink).toHaveAttribute("aria-current", "location");
    await main.getByRole("link", { name: /基本設定/ }).click();
    await expect(page.getByRole("heading", { name: "基本設定", exact: true })).toBeVisible();

    if (width < 768) {
      await expect(page.locator("#app")).toHaveAttribute("data-ready", "true");
      const sections = page.getByRole("button", { name: "設定項目" });
      await sections.focus();
      await page.keyboard.press("Enter");
      await expect(page.getByRole("menuitem", { name: "基本設定" })).toHaveAttribute("aria-current", "page");
      await page.getByRole("menuitem", { name: "通知設定" }).click();
    } else {
      const sections = page.getByRole("navigation", { name: "設定項目" });
      await expect(sections.getByRole("link", { name: "基本設定" })).toHaveAttribute("aria-current", "page");
      await sections.getByRole("link", { name: "通知設定" }).click();
    }

    await expect(page.getByRole("heading", { name: "通知設定" })).toBeVisible();
    await expect(page.getByRole("switch", { name: "メール", exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await mainNav.getByRole("link", { name: "課題一覧" }).click();
    await expect(page).toHaveURL(/\/home$/);
    await expect(mainNav.getByRole("link", { name: "課題一覧" })).toHaveAttribute("aria-current", "page");
    await page.goBack();
    await expect(page.getByRole("heading", { name: "通知設定" })).toBeVisible();
    await page.goForward();
    await expect(page.getByRole("heading", { name: "課題一覧" })).toBeVisible();
    expect(await page.evaluate(() => performance.timeOrigin)).toBe(timeOrigin);
    expect(documentRequests).toEqual([]);
  });
}

test("公開ページの主要な操作は通常・フォーカス・ホバー時に十分なコントラストがある", async ({ page }) => {
  await mockApi(page);
  for (const path of ["/", "/403", "/404", "/platform/android", "/platform/iphone-ipad-mac", "/platform/windows"]) {
    await page.goto(path);
    const action = page.locator("main").getByText(/^(ログイン|ホームへ戻る|今すぐ Web 版で試す)$/);
    await expect(action).toBeVisible();
    expect(await textContrast(action), path).toBeGreaterThanOrEqual(4.5);
    await action.focus();
    expect(await textContrast(action), path).toBeGreaterThanOrEqual(4.5);
    await action.hover();
    expect(await textContrast(action), path).toBeGreaterThanOrEqual(4.5);
    await page.mouse.move(0, 0);
  }
});

test("端末案内とエラー画面では各移動先に一度ずつフォーカスが止まる", async ({ page }) => {
  await mockApi(page);
  for (const path of ["/403", "/404", "/platform/android", "/platform/iphone-ipad-mac", "/platform/windows"]) {
    await page.goto(path);
    const main = page.getByRole("main");
    const links = main.getByRole("link");
    await expect(links).toHaveCount(path.startsWith("/platform/") ? 2 : 1);
    await expect(main.getByRole("button")).toHaveCount(0);
    await page.getByRole("button", { name: "アカウントメニュー" }).focus();
    for (const link of await links.all()) {
      await page.keyboard.press("Tab");
      await expect(link).toBeFocused();
    }
    await expect(links.first()).toHaveAttribute("href", "/");
  }
});

test("固定版で文書名と英語の案内を識別でき、幅320pxで出典URLを読める", async ({ page }) => {
  const dir = new URL("../../dist/legal/", import.meta.url);
  test.skip(!process.env.CI && !existsSync(dir), "Run npm run build to produce the deployed HTML.");
  await page.setViewportSize({ width: 320, height: 760 });
  for (const name of ["privacy", "security", "terms"]) {
    const html = await readFile(new URL(`${name}-2026-09-22.1/index.html`, dir), "utf8");
    await page.setContent(html);
    const title = await page.getByRole("heading", { level: 1 }).first().innerText();
    expect(await page.title()).toContain(title);
    await expect(page.locator("html")).toHaveAttribute("lang", "ja");
    const notice = page.getByText("An official version is provided in Japanese. English is not available right now.", { exact: true });
    await expect(notice).toHaveAttribute("lang", "en");
    await expect(page.locator("main p:lang(ja)").filter({ has: notice })).toHaveCount(1);
    await expect(page.locator("main a:lang(en)").first()).toHaveAttribute("href", /^https:\/\/app\.notion\.com\//);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  }
});

for (const colorScheme of ["light", "dark"] as const) {
  test(`アカウントメニューのフォーカス枠とログアウトの文字を識別できる（${colorScheme}）`, async ({ page }) => {
    await mockApi(page, { authenticated: true });
    await page.emulateMedia({ colorScheme });
    await page.goto("/settings");
    await page.getByRole("button", { name: /アカウントメニュー: Browser Tester/ }).press("Enter");
    const logout = page.getByRole("menuitem", { name: "ログアウト" });
    await expect(logout).toBeVisible();
    expect(await textContrast(logout)).toBeGreaterThanOrEqual(4.5);
    for (const item of [page.getByRole("menuitem").first(), logout]) {
      if (item === logout) await page.keyboard.press("End");
      await expect(item).toBeFocused();
      await expect(item).toHaveCSS("outline-style", "solid");
      expect(await contrastRatio(item, "outline")).toBeGreaterThanOrEqual(3);
      expect(await textContrast(item)).toBeGreaterThanOrEqual(4.5);
    }
  });

  test(`ガイドの外部連携の説明はホバー時も読み取れる（${colorScheme}）`, async ({ page }) => {
    await mockApi(page);
    await page.emulateMedia({ colorScheme });
    await page.goto("/guide");
    for (const name of ["カレンダー連携", "MCP サーバー"]) {
      const card = page.getByRole("link", { name });
      const description = card.locator("p");
      expect(await textContrast(description)).toBeGreaterThanOrEqual(4.5);
      await card.hover();
      await card.evaluate((node) => Promise.all(node.getAnimations().map((animation) => animation.finished)));
      expect(await textContrast(description)).toBeGreaterThanOrEqual(4.5);
    }
  });
}

test("告知の折り返しにかかわらずヘッダーロゴへのキーボードフォーカスが見える", async ({ page }) => {
  await mockApi(page, { authenticated: true, policyNotice: "2099-05-01" });
  for (const width of [320, 1280]) {
    await page.setViewportSize({ width, height: 720 });
    await page.goto("/home");
    const notice = page.getByRole("link", { name: "変更内容を確認して同意する" });
    const logo = page.getByRole("link", { name: "Taskly", exact: true });
    await expect(notice).toBeVisible();
    await page.keyboard.press("Tab");
    await expect(notice).toBeFocused();
    for (const key of ["Tab", "Shift+Tab"]) {
      await page.keyboard.press(key);
      await expect(logo).toBeFocused();
      expect(await logo.evaluate((link) => {
        const { x, y, width, height } = link.getBoundingClientRect();
        return link.contains(document.elementFromPoint(x + width / 2, y + height / 2));
      })).toBe(true);
      await page.keyboard.press("Tab");
    }
  }
});

test.describe("英語ブラウザーの画面遷移", () => {
  test.use({ locale: "en-US", colorScheme: "dark" });

  test("固定の本文・管理ナビゲーションと翻訳されたメニューがそれぞれの言語を示す", async ({ page }) => {
    await mockApi(page, { authenticated: true, admin: true });
    await page.goto("/guide");
    const html = page.locator("html");
    const account = page.getByRole("button", { name: /Account menu: Browser Tester/ });
    await expect(account).toHaveAttribute("lang", "en");
    await expect(html).toHaveAttribute("lang", "ja");
    const timeOrigin = await page.evaluate(() => performance.timeOrigin);
    await account.click();
    await expect(page.getByRole("menu")).toHaveAttribute("lang", "en");
    await page.getByRole("menuitem", { name: "Task List" }).click();
    await expect(html).toHaveAttribute("lang", "en");
    await page.goBack();
    await expect(html).toHaveAttribute("lang", "ja");
    expect(await page.evaluate(() => performance.timeOrigin)).toBe(timeOrigin);
    await page.goto("/admin");
    await expect(account).toBeVisible();
    await expect(html).toHaveAttribute("lang", "ja");
    const nav = page.getByRole("navigation", { name: "管理画面のメニュー" });
    await nav.getByRole("link", { name: "通報" }).click();
    await expect(page.getByRole("heading", { name: "User Reports" })).toBeVisible();
    await expect(html).toHaveAttribute("lang", "en");
    await expect(nav).toHaveAttribute("lang", "ja");
    await changeBrowserLanguages(page, ["ja-JP"]);
    await expect(page.getByRole("button", { name: /アカウントメニュー/ })).toHaveAttribute("lang", "ja");
    await expect(html).toHaveAttribute("lang", "en");
  });

  test("配信ビルドの課題一覧を直接開くとアプリの起動前から英語で表示する", async ({ page }) => {
    const dist = new URL("../../dist/", import.meta.url);
    const home = new URL("home/index.html", dist);
    test.skip(!process.env.CI && !existsSync(home), "Run npm run build to produce the deployed HTML.");
    const html = await readFile(home, "utf8");
    await mockApi(page, { authenticated: true });
    let releaseScripts!: () => void;
    const appScripts = new Promise<void>((resolve) => { releaseScripts = resolve; });
    await page.route("**/assets/*", async (route) => {
      const asset = basename(new URL(route.request().url()).pathname);
      if (route.request().resourceType() === "script") await appScripts;
      await route.fulfill({ path: fileURLToPath(new URL(`assets/${asset}`, dist)) });
    });

    try {
      // Leave the English template out of the first response to simulate an
      // HTML document that has only streamed as far as the Japanese markup.
      const partial = html.slice(0, html.indexOf('<template id="home-english">'));
      await page.route("**/home/", (route) => route.fulfill({ body: partial, contentType: "text/html" }), { times: 1 });
      await page.goto("/home/", { waitUntil: "commit" });
      const japaneseHeading = page.locator("main h1").filter({ hasText: "課題一覧" });
      await expect(japaneseHeading).toHaveCount(1);
      await expect(japaneseHeading).toBeHidden();

      await page.route("**/home/", (route) => route.fulfill({ body: html, contentType: "text/html" }));
      await page.reload({ waitUntil: "commit" });
      await expect(page.getByRole("heading", { level: 1, name: "Task List" })).toBeVisible();
      await expect(japaneseHeading).toHaveCount(0);
      await expect(page.locator("html")).toHaveAttribute("lang", "en");
      expect(await page.locator("#app").getAttribute("data-ready")).toBeNull();
    } finally {
      releaseScripts();
    }
    await expect(page.locator("#app")).toHaveAttribute("data-ready", "true");
    await expect(page.getByRole("heading", { level: 1, name: "Task List" })).toBeVisible();
  });

  test("保存済み設定に関係なく、端末テーマとブラウザー言語がリロードなしの遷移で維持される", async ({ page }) => {
    await mockApi(page, { authenticated: true });
    await page.addInitScript(() => {
      localStorage.setItem("theme", "light");
      localStorage.setItem("display_lang", "ja");
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/home");
    await expect(page.getByRole("heading", { name: "Task List" })).toBeVisible();
    const timeOrigin = await page.evaluate(() => performance.timeOrigin);
    await page.getByRole("link", { name: "More", exact: true }).click();
    await expect(page.getByRole("heading", { name: "More", exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Company Guidance", exact: true })).toBeVisible();
    await page.getByRole("link", { name: "Settings", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Settings", exact: true })).toBeVisible();
    await expect(page.locator("html")).toHaveCSS("color-scheme", "dark");
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await page.getByRole("link", { name: "Task List", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Task List" })).toBeVisible();
    expect(await page.evaluate(() => performance.timeOrigin)).toBe(timeOrigin);
    await expect(page.locator("html")).toHaveCSS("color-scheme", "dark");
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await page.emulateMedia({ colorScheme: "light" });
    await expect(page.locator("html")).toHaveCSS("color-scheme", "light");
  });
});

test("アカウントメニューからガイドに遷移し、履歴とメニューを操作できる", async ({ page }) => {
  await mockApi(page, { authenticated: true });
  await page.goto("/settings/overview");
  const account = page.getByRole("button", { name: /アカウントメニュー: Browser Tester/ });
  await expect(account).toBeVisible();
  const timeOrigin = await page.evaluate(() => performance.timeOrigin);
  await account.click();
  await page.getByRole("menuitem", { name: "ガイド", exact: true }).click();
  await expect(page).toHaveURL(/\/guide$/);
  await expect(page.getByRole("menu")).toHaveCount(0);
  await account.click();
  await expect(page.getByRole("menuitem", { name: "課題一覧" })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "設定", exact: true })).toHaveAttribute("href", "/settings/overview");
  await page.goBack();
  await expect(page.getByRole("heading", { name: "設定", exact: true })).toBeVisible();
  await expect(account).toHaveAttribute("aria-expanded", "false");
  await account.click();
  await expect(page.getByRole("menuitem", { name: "ガイド", exact: true })).toBeVisible();
  expect(await page.evaluate(() => performance.timeOrigin)).toBe(timeOrigin);
});

test("公開ページから保護ページへの遷移でもログインを要求する", async ({ page }) => {
  await mockApi(page);
  const oauthStart = new URL(process.env.PUBLIC_AUTH_OAUTH_START_URL!);
  await page.route(`${oauthStart.origin}${oauthStart.pathname}**`, (route) =>
    route.fulfill({ status: 200, contentType: "text/html", body: "OAuth start reached" }),
  );
  await page.goto("/guide");
  await page.getByRole("link", { name: "設定へ →" }).click();
  await expect(page.getByText("OAuth start reached")).toBeVisible();
  await expect(page).toHaveURL((url) => url.origin === oauthStart.origin && url.pathname === oauthStart.pathname);
  expect(new URL(page.url()).searchParams.get("next")).toBe("/settings/overview");
});

test("公開ページから保護ページへの遷移でも規約同意を要求する", async ({ page }) => {
  await mockApi(page, { authenticated: true, agreedPolicies: false });
  await page.goto("/guide");
  await page.getByRole("link", { name: "設定へ →" }).click();
  await expect(page).toHaveURL(/\/consent\?next=%2Fsettings%2Foverview$/);
});

test("ヘッダーロゴは認証確認中も有効で、ログイン確認後にホームを指す", async ({ page }) => {
  await mockApi(page, { authenticated: true, meDelayMs: 700 });
  await page.goto("/platform/android");

  const logo = page.locator("header").getByRole("link", { name: "Taskly" });
  await expect(logo).toBeVisible();
  await expect(logo).toHaveAttribute("href", "/");
  await expect(logo).toHaveAttribute("href", "/home", { timeout: 5_000 });
});

test("未ログイン時のヘッダーロゴは公開トップを指す", async ({ page }) => {
  await mockApi(page, { authenticated: false });
  await page.goto("/platform/android");

  const logo = page.locator("header").getByRole("link", { name: "Taskly" });
  await expect(logo).toBeVisible();
  await expect(logo).toHaveAttribute("href", "/");
});

async function minimumAdjacentContrast(page: Page, layers: string[]) {
  return page.evaluate((colors) => {
    const ctx = document.createElement("canvas").getContext("2d")!;
    function luminance(color: string) {
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, 1, 1);
      const [r, g, b] = Array.from(ctx.getImageData(0, 0, 1, 1).data, (byte) => {
        const channel = byte / 255;
        return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    }
    const levels = colors.map(luminance);
    return Math.min(...levels.slice(1).map((level, index) => {
      const previous = levels[index];
      return (Math.max(previous, level) + 0.05) / (Math.min(previous, level) + 0.05);
    }));
  }, layers);
}

test("オフのスイッチは明暗両テーマで背景、帯、つまみを判別できる", async ({ page }) => {
  await mockApi(page, { authenticated: true });
  await page.goto("/home");
  await page.getByRole("button", { name: "新規作成" }).first().click();
  const toggle = page.getByRole("switch", { name: "提出必須" });
  await expect(toggle).not.toBeChecked();
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    await expect.poll(async () => {
      const colors = await toggle.evaluate((el) => [
        getComputedStyle(el.closest('[role="dialog"]')!).backgroundColor,
        getComputedStyle(el).backgroundColor,
        getComputedStyle(el.firstElementChild!).backgroundColor,
      ]);
      return minimumAdjacentContrast(page, colors);
    }).toBeGreaterThanOrEqual(3);
  }
  await toggle.press("Space");
  await expect(toggle).toBeChecked();
});

test("課題ごとの完了チェックボックスをキーボードで操作でき、他のボタンは状態を変えない", async ({ page }) => {
  const api = await mockApi(page, { authenticated: true });
  api.tasks.push(
    { id: 1, title: "数学の課題", subject_id: 1, deadline: "2099-12-01", is_completed: false },
    { id: 2, title: "英語の課題", subject_id: 1, deadline: "2099-12-01", is_completed: true },
  );
  await page.goto("/home");
  await expect(page.locator("#app")).toHaveAttribute("data-ready", "true");

  const math = page.getByRole("checkbox", { name: "数学の課題: 完了" });
  const english = page.getByRole("checkbox", { name: "英語の課題: 完了" });
  await expect(math).not.toBeChecked();
  await expect(english).toBeChecked();
  const colors = await math.evaluate((box) => [
    getComputedStyle(box.closest("li")!).backgroundColor,
    getComputedStyle(box).borderColor,
  ]);
  expect(await minimumAdjacentContrast(page, colors)).toBeGreaterThanOrEqual(3);
  await math.focus();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Tab");
  await expect(math).toBeFocused();
  expect(await math.evaluate((element) => element.matches(":focus-visible"))).toBe(true);
  expect(await math.evaluate((element) => getComputedStyle(element).boxShadow)).not.toBe("none");
  await page.keyboard.press("Space");
  await expect(math).toBeChecked();
  const mathCard = page.getByRole("listitem").filter({ has: math });
  await expect(mathCard).toHaveCSS("border-style", "dashed");
  await expect(mathCard).toHaveCSS("opacity", "1");
  await expect.poll(() => api.tasks[0].is_completed, { timeout: 6_000 }).toBe(true);
  await expect(mathCard).toHaveCSS("border-style", "solid");

  await english.focus();
  await expect(english).toBeFocused();
  expect(await english.evaluate((element) => element.matches(":focus-visible"))).toBe(true);
  expect(await english.evaluate((element) => getComputedStyle(element).boxShadow)).not.toBe("none");
  await page.keyboard.press("Space");
  await expect(english).not.toBeChecked();
  await expect.poll(() => api.tasks[1].is_completed, { timeout: 6_000 }).toBe(false);

  await page.getByRole("button", { name: "アクション" }).first().click();
  await expect(math).toBeChecked();
  await page.keyboard.press("Escape");
  await page.getByText("数学の課題").click();
  await expect(math).not.toBeChecked();
});

test("API 失敗を表示し、再読み込みで復帰する", async ({ page }) => {
  await mockApi(page, { failFirstSearch: true });
  await login(page);
  await expect(page.getByText("temporary outage", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "再読み込み" }).click();
  await expect(page.getByRole("button", { name: "新規作成" }).first()).toBeVisible();
});

test("危険操作のボタンは通常・フォーカス・ホバー時に十分なコントラストがある", async ({ page }) => {
  await mockApi(page, { authenticated: true, admin: true });
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    for (const [path, name] of [["/settings/basic", "退会手続きへ"], ["/admin/subject", "削除"]]) {
      await page.goto(path);
      const action = page.getByRole("button", { name, exact: true });
      await expect(action).toBeEnabled();
      expect(await textContrast(action), `${colorScheme} ${name}`).toBeGreaterThanOrEqual(4.5);
      await action.focus();
      expect(await textContrast(action), `${colorScheme} ${name} focus`).toBeGreaterThanOrEqual(4.5);
      await action.hover();
      expect(await textContrast(action), `${colorScheme} ${name} hover`).toBeGreaterThanOrEqual(4.5);
      await page.mouse.move(0, 0);
    }
  }
});

test("管理者が教科を作成できる", async ({ page }) => {
  const api = await mockApi(page, { admin: true });
  await login(page);
  await page.goto("/admin/subject");
  await expect(page.locator("#app")).toHaveAttribute("data-ready", "true");
  await expect(page.getByRole("heading", { name: "教科管理" })).toBeVisible();
  await page.getByRole("button", { name: "教科を追加" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("textbox", { name: "名前(日本語)" }).fill("理科");
  await dialog.getByRole("textbox", { name: "名前(英語・任意)" }).fill("Science");
  await dialog.getByRole("button", { name: "開始日時（任意） 開始日時を選択" }).press("Enter");
  const starts = page.getByRole("dialog", { name: "開始日時（任意）", exact: true });
  await expect(starts).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(starts).toBeHidden();
  await expect(dialog.getByRole("button", { name: "有効期限（任意） 終了日時を選択" })).toBeVisible();
  await dialog.getByRole("button", { name: "作成" }).click();
  await expect(page.getByRole("cell", { name: "理科" })).toBeVisible();
  expect(api.subjects.at(-1)?.name_ja).toBe("理科");
  await page.getByRole("row").filter({ hasText: "理科" }).getByRole("button", { name: "編集" }).click();
  await expect(dialog.getByRole("textbox", { name: "名前(日本語)" })).toHaveValue("理科");
  await expect(dialog.getByRole("textbox", { name: "名前(英語・任意)" })).toHaveValue("Science");
});

test("通報管理のタスクIDラベルが絞り込み後も表示される", async ({ page }) => {
  await mockApi(page, { admin: true, authenticated: true });
  await page.goto("/admin/reports");
  const filter = page.getByRole("textbox", { name: "Filter by task ID" });
  await filter.fill("42");
  await expect(page.getByText("No reports")).toBeVisible();
  await expect(page.getByText("Filter by task ID")).toBeVisible();
  await expect(filter).toHaveValue("42");
});

test("通知スイッチの名前・状態が日本語と英語で読み取れ、キーボードで操作できる", async ({ page }) => {
  await mockApi(page);
  await page.route("http://localhost:3063/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/settings/notification-methods") {
      return route.fulfill({ json: { email: true, webpush: false } });
    }
    if (path === "/settings/notification-types") {
      return route.fulfill({ json: { TASK: true, TASK_MORNING: true, TASK_EVENING: false, DAYSHIFT: true } });
    }
    if (path === "/push/devices") return route.fulfill({ json: [] });
    if (path === "/push/vapidPublicKey") return route.fulfill({ json: { publicKey: "unused" } });
    return route.fallback();
  });
  await login(page);
  await page.goto("/settings/notifications");
  await expect(page.locator("#app")).toHaveAttribute("data-ready", "true");

  for (const [name, checked] of [
    ["メール", true], ["Webプッシュ通知", false], ["期限が近い課題", true],
    ["朝の通知", true], ["夕方の通知", false], ["日直のお知らせ", true],
  ] as const) {
    await expect(page.getByRole("switch", { name, exact: true })).toHaveAttribute("aria-checked", String(checked));
  }

  const email = page.getByRole("switch", { name: "メール", exact: true });
  await email.focus();
  await page.keyboard.press("Space");
  await expect(email).toHaveAttribute("aria-checked", "false");
  await expect(email).toBeEnabled();
  const deviceSettings = page.getByRole("button", { name: "通知端末の設定" });
  await expect(deviceSettings).toBeEnabled();
  await email.focus();
  await page.keyboard.press("Tab");
  const push = page.getByRole("switch", { name: "Webプッシュ通知" });
  if (await push.isEnabled()) {
    await expect(push).toBeFocused();
    await page.keyboard.press("Tab");
  }
  // Other devices can be managed even if this browser has no subscription.
  await expect(deviceSettings).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("switch", { name: "期限が近い課題" })).toBeFocused();

  await changeBrowserLanguages(page, ["en"]);
  for (const name of ["Email", "Web push notifications", "Tasks due soon", "Morning notifications", "Evening notifications", "Day shift notifications"]) {
    await expect(page.getByRole("switch", { name, exact: true })).toBeVisible();
  }
  await expect(page.getByRole("switch", { name: "Email", exact: true })).toHaveAttribute("aria-checked", "false");
});

for (const width of [320, 390, 1440]) {
  test(`ユーザー情報とメニューをフッターなしで操作できる (${width}px)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await mockApi(page, { authenticated: true, admin: true });
    await page.goto("/settings");

    const account = page.getByRole("button", { name: /アカウントメニュー: Browser Tester/ });
    await expect(account).toBeVisible();
    await expect(account).toContainText("Browser Tester");
    await expect(page.locator("footer")).toHaveCount(0);
    const box = await account.boundingBox();
    expect(box?.y).toBeDefined();
    if (width < 768) {
      expect(box!.y).toBeLessThan(80);
    } else {
      expect(box!.y + box!.height).toBeGreaterThan(800);
      expect(box!.x).toBeLessThan(30);
    }

    await account.click();
    await expect(page.getByRole("menuitem", { name: "規約とポリシー" })).toHaveAttribute("href", "https://policies.taskly.iy0306.com/");
    await expect(page.getByRole("menuitem", { name: "退会後のデータ取扱い" })).toHaveCount(0);
    await expect(page.getByRole("menuitem", { name: "ガイド" })).toHaveAttribute("href", "/guide");
    await expect(page.getByRole("menuitem", { name: "API リファレンス" })).toBeVisible();
    await expect(page.getByRole("menuitem", { name: "5年次の選択科目" })).toBeVisible();
    await expect(page.getByRole("menuitem", { name: "管理", exact: true })).toBeVisible();
    await expect(page.getByRole("menuitem", { name: "ログアウト" })).toBeVisible();
    await expect(page.getByRole("menuitem", { name: "テーマ" })).toHaveCount(0);
    await expect(page.getByRole("menuitem", { name: "表示言語" })).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  });
}

test("未ログインの公開ページでもログインと規約にアクセスできる", async ({ page }) => {
  await mockApi(page);
  await page.goto("/");
  await expect(page.locator("footer")).toHaveCount(0);
  await expect(page.locator("#app")).toHaveAttribute("data-ready", "true");
  await page.getByRole("button", { name: "アカウントメニュー" }).click();
  await expect(page.getByRole("menuitem", { name: "ログイン" })).toHaveAttribute("href", "/login");
  await expect(page.getByRole("menuitem", { name: "規約とポリシー" })).toHaveAttribute("href", "https://policies.taskly.iy0306.com/");
  await expect(page.getByRole("menuitem", { name: "退会後のデータ取扱い" })).toHaveCount(0);
  await expect(page.getByRole("menuitem", { name: "表示言語" })).toHaveCount(0);
  await expect(page.getByRole("menuitem", { name: "テーマ" })).toHaveCount(0);
});

test("同意画面の未選択チェックボックスは背景と区別でき、キーボードで選択できる", async ({ page }) => {
  await mockApi(page, { authenticated: true });
  await page.goto("/consent");
  const boxes = page.getByRole("checkbox");
  await expect(boxes).toHaveCount(3);
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    for (const box of await boxes.all()) {
      await expect(box).not.toBeChecked();
      await expect(box).toHaveCSS("border-bottom-style", "solid");
      expect(await contrastRatio(box, "border")).toBeGreaterThanOrEqual(3);
    }
  }
  for (const box of await boxes.all()) await box.press("Space");
  await expect(page.getByRole("button", { name: "同意して進む" })).toBeEnabled();
});

test("通知設定と同意画面がブラウザーの言語設定に追従する", async ({ page }) => {
  await mockApi(page);
  await login(page);
  await page.goto("/settings/notifications");
  await expect(page.getByRole("heading", { name: "通知設定" }).first()).toBeVisible();
  await expect(page.locator("#app")).toHaveAttribute("data-ready", "true");
  await changeBrowserLanguages(page, ["fr-CA", "en-US"]);
  await expect(page.getByRole("heading", { name: "Notification Settings" }).first()).toBeVisible();
  await expect(page.getByText("Web push notifications", { exact: true })).toBeVisible();
  await expect(page.getByText("Tasks due soon", { exact: true })).toBeVisible();
  await expect(page.getByText("To receive notifications, enable both a notification method and a notification type.")).toBeVisible();

  await page.goto("/consent");
  await changeBrowserLanguages(page, ["en-US"]);
  await expect(page.getByRole("heading", { name: "Before you continue" })).toBeVisible();
  await expect(page.getByText("I agree to the Terms")).toBeVisible();
  await expect(page.locator("#app")).toHaveAttribute("data-ready", "true");
  await changeBrowserLanguages(page, ["fr-CA", "ja-JP"]);
  await expect(page.locator("html")).toHaveAttribute("lang", "ja");
  await expect(page.getByRole("heading", { name: "ご利用にあたって" })).toBeVisible();
});

test("設定詳細画面と日時選択の文言が英語・日本語に切り替わる", async ({ page }) => {
  test.setTimeout(60_000);
  await mockApi(page, { authenticated: true });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "languages", { configurable: true, value: ["en-US"] });
  });
  await page.route("http://localhost:3063/graphql", async (route) => {
    const query = route.request().postDataJSON()?.query || "";
    const respond = (data: unknown) => route.fulfill({ json: { data } });
    if (query.includes("apiKeys{")) return respond({ apiKeys: [
      { id: 1, description: "CI", is_valid: true, created_at: "2026-01-01T00:00:00Z", expires_at: "2027-01-01T00:00:00Z" },
    ] });
    if (query.includes("icalTokens{")) {
      if (query.includes(" kind ")) {
        return route.fulfill({ json: { errors: [{ message: 'Cannot query field "kind" on type "IcalToken".' }] } });
      }
      return respond({ icalTokens: [
        { id: 2, description: "Personal", url: "https://example.test/calendar", created_at: "2026-01-01T00:00:00Z", expires_at: "2027-01-01T00:00:00Z" },
      ] });
    }
    if (query.includes("mcpInfo{")) return respond({ mcpInfo: { enabled: true, has_token: true, expires_at: "2027-01-01T00:00:00Z" } });
    if (query.includes("myLogs(")) return respond({ myLogs: [] });
    return route.fallback();
  });
  await page.goto("/settings/basic");
  await expect(page.getByRole("heading", { name: "Basic Settings" }).first()).toBeVisible();
  await expect(page.getByRole("link", { name: "account data policy" })).toHaveAttribute("href", "https://policies.taskly.iy0306.com/account-data/");
  await expect(page.getByText("Email language")).toBeVisible();

  await page.goto("/settings/api-keys");
  await expect(page.getByRole("heading", { name: "API Keys" }).first()).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Description (optional)" })).toBeVisible();
  const emptyExpiry = page.getByRole("button", { name: "Expiration (optional) Select date and time" });
  await expect(emptyExpiry).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "Expiration" })).toBeVisible();
  await page.getByRole("button", { name: "Update expiration" }).click();
  await expect(page.getByRole("dialog").getByText("Set or update expiration")).toBeVisible();
  const edit = page.getByRole("dialog", { name: "Set or update expiration" });
  await edit.getByRole("button", { name: /Expiration \(optional\) 2027\/01\/01/ }).click();
  const picker = page.getByRole("dialog", { name: "Expiration (optional)", exact: true });
  await expect(picker.getByText("Time", { exact: true })).toBeVisible();
  await picker.getByRole("button", { name: "Clear" }).click();
  await expect(edit.getByRole("button", { name: "Expiration (optional) Select date and time" })).toBeVisible();

  await page.goto("/settings/ical");
  await expect(emptyExpiry).toBeVisible();
  await expect(page.getByRole("button", { name: "Update expiration" })).toBeVisible();
  await expect(page.getByRole("row").filter({ hasText: "Personal" }).getByRole("cell", { name: "Tasks", exact: true })).toBeVisible();
  const calendarType = page.getByRole("combobox", { name: "Calendar type" });
  await calendarType.click();
  await expect(page.getByRole("option", { name: "Class timetable" })).toBeDisabled();
  await expect(page.getByRole("option", { name: "School events" })).toBeDisabled();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Delete" }).last().click();
  await expect(page.getByRole("dialog").getByText("Delete this iCal URL?")).toBeVisible();

  await page.goto("/settings/mcp");
  await expect(page.getByRole("heading", { name: "MCP Settings" }).first()).toBeVisible();
  await expect(page.getByRole("heading", { name: "Connect to Taskly" })).toBeVisible();
  await expect(page.getByText("https://mcp.taskly.iy0306.com/mcp", { exact: true })).toBeVisible();
  await expect(page.getByText("Authorization: Bearer <issued token>", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Update expiration" }).click();
  await expect(page.getByRole("dialog").getByText("Expiration (optional)")).toBeVisible();
  await changeBrowserLanguages(page, ["ja"]);
  await expect(page.getByRole("dialog").getByText("有効期限(任意)")).toBeVisible();
  await page.getByRole("button", { name: /有効期限\(任意\) 2027\/01\/01/ }).press("Enter");
  await expect(page.getByRole("dialog", { name: "有効期限(任意)", exact: true })).toBeVisible();

  await page.goto("/guide/mcp");
  await changeBrowserLanguages(page, ["ja-JP"]);
  await expect(page.getByRole("heading", { name: "接続までの流れ" })).toBeVisible();
  await expect(page.getByText("https://mcp.taskly.iy0306.com/mcp", { exact: true }).last()).toBeVisible();
  await expect(page.getByText("接続できないとき", { exact: true })).toBeVisible();
});


test("iCal設定で学年・学科の選択なしに3種類のURLを個別に発行できる", async ({ page }) => {
  await mockApi(page, { authenticated: true });
  const issued: Array<{ id: number; kind: string; url: string; created_at: string }> = [];
  await page.route("http://localhost:3063/graphql", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    const { query, variables = {} } = route.request().postDataJSON();
    if (query.includes("icalTokens{")) return route.fulfill({ json: { data: { icalTokens: issued } }, headers: corsHeaders });
    if (query.includes("icalCreate(")) {
      expect(query).not.toContain("cohort_id");
      const id = issued.length + 1;
      const issue = {
        id,
        kind: variables.k ?? "tasks",
        url: `https://example.test/ical/${id}.ics`,
        created_at: "2026-12-01T00:00:00Z",
      };
      issued.push(issue);
      return route.fulfill({ json: { data: { icalCreate: issue } }, headers: corsHeaders });
    }
    return route.fallback();
  });

  await page.goto("/settings/ical");
  const kind = page.getByRole("combobox", { name: "カレンダーの種類" });
  const issue = page.getByRole("button", { name: "URLを発行" });
  await expect(kind).toHaveText("課題");
  await issue.click();
  await expect(page.getByRole("cell", { name: "課題", exact: true })).toBeVisible();

  await page.goto("/settings/ical?kind=timetable&cohort=ec5");
  await expect(kind).toHaveText("授業時間割");
  await expect(page.getByRole("combobox")).toHaveCount(1);
  await expect(issue).toBeEnabled();
  await issue.click();
  await expect(page.getByRole("cell", { name: "授業時間割", exact: true })).toBeVisible();

  await kind.click();
  await page.getByRole("option", { name: "年間行事予定", exact: true }).click();
  await expect(kind).toHaveText("年間行事予定");
  await issue.click();
  await expect(page.getByRole("cell", { name: "年間行事予定", exact: true })).toBeVisible();

  await page.goto("/settings/ical?kind=timetable");
  await expect(kind).toHaveText("授業時間割");
  await page.setViewportSize({ width: 390, height: 800 });
  await expect(issue).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  expect(issued.map((item) => item.kind)).toEqual(["tasks", "timetable", "events"]);
});

for (const width of [320, 390]) {
  test(`スマホ${width}pxで長い課題をスクロールして登録できる`, async ({ page }) => {
    await page.setViewportSize({ width, height: 640 });
    const api = await mockApi(page, { authenticated: true });
    await page.goto("/tasks/new");
    const timeOrigin = await page.evaluate(() => performance.timeOrigin);
    await page.getByLabel("タイトル", { exact: true }).fill("Teamsで知らされた課題");
    await expect(page.getByRole("button", { name: "新規作成", exact: true })).toBeDisabled();
    await page.getByLabel("サブジェクト").click();
    await page.getByRole("option", { name: "数学" }).click();
    const deadline = page.getByRole("button", { name: "期限", exact: true });
    await expect(page.getByRole("grid")).toHaveCount(0);
    await deadline.press("Enter");
    await expect(deadline).toHaveAttribute("aria-expanded", "true");
    await showOctober2099(page);
    await page.getByRole("button", { name: "次の月へ" }).click();
    await expect(page.getByRole("grid", { name: /2099年11月/ })).toBeVisible();
    await page.getByRole("button", { name: "前の月へ" }).click();
    const october = page.getByRole("grid", { name: /2099年10月/ });
    const saturday = october.getByRole("button", { name: /2099年10月17日/ });
    await saturday.focus();
    await saturday.press("ArrowLeft");
    const friday = october.getByRole("button", { name: /2099年10月16日/ });
    await expect(friday).toBeFocused();
    await friday.press("Space");
    await expect(friday).toHaveAccessibleName(/選択済み/);
    await expect(deadline).toContainText("2099/10/16 (金)");
    await expect(page.getByRole("button", { name: "新規作成", exact: true })).toBeDisabled();
    await page.getByRole("button", { name: "範囲選択" }).click();
    await page.getByRole("button", { name: "5限", exact: true }).click();
    await page.getByRole("button", { name: "6限", exact: true }).click();
    await page.getByRole("button", { name: "適用" }).click();
    await expect(deadline).toBeFocused();
    await expect(deadline).toContainText("5〜6限まで");
    await deadline.click();
    await expect(friday).toHaveAccessibleName(/選択済み/);
    await saturday.click();
    await expect(deadline).toContainText("2099/10/17 (土)");
    await page.getByRole("button", { name: "閉じる", exact: true }).click();
    await expect(deadline).toContainText("2099/10/16 (金)");

    await page.getByText("詳細を追加（任意）", { exact: true }).click();
    await page.getByLabel("説明 （任意）").fill("長い説明\n".repeat(100));
    await page.locator('input[type="file"]').setInputFiles({ name: "notice.png", mimeType: "image/png", buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWQAAAABJRU5ErkJggg==", "base64") });
    // Reduced available height models the layout constraint while a phone keyboard is open.
    await page.setViewportSize({ width, height: 360 });
    await page.getByLabel("タイトル", { exact: true }).focus();
    await expect(page.getByLabel("タイトル", { exact: true })).toBeInViewport();
    const submit = page.getByRole("button", { name: "新規作成", exact: true });
    await submit.scrollIntoViewIfNeeded();
    await expect(submit).toBeInViewport();
    const submitBox = await submit.boundingBox();
    const navBox = await page.getByRole("navigation", { name: "メインナビゲーション" }).boundingBox();
    expect(submitBox!.y + submitBox!.height).toBeLessThan(navBox!.y);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.screenshot({ path: `test-results/mobile-task-${width}.png`, fullPage: true });
    await submit.click();
    await expect(page).toHaveURL(/\/home$/);
    await expect(page.getByText("Teamsで知らされた課題", { exact: true })).toBeVisible();
    expect(await page.evaluate(() => performance.timeOrigin)).toBe(timeOrigin);
    expect(api.tasks).toHaveLength(1);
    expect(api.tasks[0]).toMatchObject({
      deadline: "2099-10-16",
      deadline_since: "P5",
      deadline_until: "P6",
    });
    expect(api.tasks[0].description).toContain("長い説明\n");
    expect(api.uploadedKeys).toHaveLength(1);
  });
}

async function dismissNotification(page: Page, name: string) {
  const dismiss = page.getByRole("button", { name, exact: true });
  await expect(dismiss).toBeVisible();
  await page.keyboard.press("F8");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await expect(dismiss).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(dismiss).toBeHidden();
}

test("作成ダイアログを開いたままキーボードで通知を閉じて元の操作位置に戻れる", async ({ page }) => {
  await mockApi(page, { authenticated: true });
  await page.goto("/home");
  await changeBrowserLanguages(page, ["en-US"]);
  await page.getByRole("button", { name: "New task", exact: true }).first().click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Title", { exact: true }).fill("Test");
  const submit = dialog.getByRole("button", { name: "Create", exact: true });
  await submit.press("Enter");
  await dismissNotification(page, "Dismiss notification");
  await expect(submit).toBeFocused();
  await page.keyboard.press("F8");
  await expect(submit).toBeFocused();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await expect(dialog.getByLabel("Title", { exact: true })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
});

test("モバイルの教科追加ドロワー内からも通知に移動して閉じられる", async ({ page }) => {
  await mockApi(page, { authenticated: true, admin: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/admin/subject");
  await page.getByRole("button", { name: "教科を追加" }).click();
  const drawer = page.locator('[data-slot="drawer-content"]');
  const submit = drawer.getByRole("button", { name: "作成", exact: true });
  await submit.press("Enter");
  await dismissNotification(page, "通知を閉じる");
  await expect(submit).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(drawer).toBeHidden();
});

test("登録失敗後も入力を保持し、再試行で一件だけ登録する", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 640 });
  const api = await mockApi(page, { authenticated: true });
  let fail = true;
  await page.route("http://localhost:3063/graphql", async (route) => {
    if (fail && route.request().postDataJSON()?.query.includes("createTask(")) {
      fail = false;
      return route.fulfill({ status: 503, headers: corsHeaders, json: { errors: [{ message: "temporary outage" }] } });
    }
    return route.fallback();
  });
  await page.goto("/tasks/new");
  await page.getByLabel("タイトル", { exact: true }).fill("再試行の課題");
  await page.getByLabel("サブジェクト").click();
  await page.getByRole("option", { name: "数学" }).click();
  await page.getByLabel("期限", { exact: true }).click();
  await showOctober2099(page);
  await page.getByRole("button", { name: /2099年10月16日/ }).click();
  await page.getByRole("button", { name: "適用" }).click();
  await page.getByRole("button", { name: "新規作成", exact: true }).click();
  await expect(page.getByText("temporary outage", { exact: true })).toBeVisible();
  const title = page.getByLabel("タイトル", { exact: true });
  await title.focus();
  await dismissNotification(page, "通知を閉じる");
  await expect(title).toBeFocused();
  await expect(page.getByLabel("タイトル", { exact: true })).toHaveValue("再試行の課題");
  await expect(page).toHaveURL(/\/tasks\/new$/);
  await page.getByRole("button", { name: "新規作成", exact: true }).click();
  await expect(page).toHaveURL(/\/home$/);
  expect(api.tasks).toHaveLength(1);
});


test("小テストの完了操作を無効化し、課題ごとに上書きできる", async ({ page }) => {
  const api = await mockApi(page, { authenticated: true });
  await page.goto("/home");
  await page.getByRole("button", { name: "新規作成" }).first().click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("タイトル").fill("小テスト課題");
  await dialog.getByLabel("サブジェクト", { exact: true }).click();
  await page.getByRole("option", { name: "数学" }).click();
  await dialog.getByLabel("期限", { exact: true }).click();
  const deadline = page.getByRole("dialog", { name: "期限", exact: true });
  await deadline.getByRole("button", { name: /^今日、/ }).click();
  await deadline.getByRole("button", { name: "適用" }).click();
  await dialog.getByLabel("タイプ", { exact: true }).click();
  await page.getByRole("option", { name: "小テスト", exact: true }).click();
  await expect(dialog.getByRole("switch", { name: "完了マークを無効にする" })).toBeChecked();
  await dialog.getByRole("button", { name: "新規作成", exact: true }).click();
  await expect.poll(() => api.tasks.length).toBe(1);
  await expect(page.getByRole("checkbox", { name: "小テスト課題: 完了" })).toHaveCount(0);
  const completions: string[] = [];
  page.on("request", (request) => {
    if (request.url().endsWith("/graphql") && /completeTask/.test(request.postData() || "")) completions.push(request.postData()!);
  });
  await page.getByText("小テスト課題", { exact: true }).click();
  await page.waitForTimeout(3300);
  expect(completions).toHaveLength(0);
  await page.getByRole("button", { name: "アクション" }).click();
  await page.getByRole("button", { name: "編集", exact: true }).click();
  await page.getByRole("switch", { name: "完了マークを無効にする" }).click();
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await page.getByRole("checkbox", { name: "小テスト課題: 完了" }).click();
  await expect.poll(() => api.tasks[0].is_completed, { timeout: 6000 }).toBe(true);
});

test("管理者がタイプ別の完了マーク初期値を保存できる", async ({ page }) => {
  await mockApi(page, { authenticated: true, admin: true });
  await page.goto("/admin/task-defaults");
  const quiz = page.getByRole("switch", { name: "小テスト — 完了マークを無効にする" });
  await expect(quiz).toBeChecked();
  await quiz.click();
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await expect(page.getByText("更新しました", { exact: true })).toBeVisible();
  await page.reload();
  await expect(quiz).not.toBeChecked();
});

test("編集フォームは保存済みの課題タイプを表示し、言語変更後も同じ値を保存する", async ({ page }) => {
  const api = await mockApi(page, { authenticated: true });
  api.tasks.push({ id: 42, title: "タイプ表示テスト", subject_id: 1, deadline: "2099-10-15", type: "ONLINE", is_completed: false });
  await page.goto("/home");
  await expect(page.getByText("タイプ表示テスト")).toBeVisible();
  await page.getByRole("button", { name: "アクション" }).click();
  await page.getByRole("button", { name: "編集", exact: true }).click();
  const type = page.locator("#ed-42-type");
  await expect(type).toHaveText("オンライン");
  await changeBrowserLanguages(page, ["en"]);
  await expect(type).toHaveText("Online");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect.poll(() => api.tasks[0].type).toBe("ONLINE");
  await page.getByRole("button", { name: "Actions", exact: true }).click();
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await type.click();
  await page.getByRole("option", { name: "Quiz", exact: true }).click();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect.poll(() => api.tasks[0].type).toBe("QUIZ");
});


test("画像ごとの進捗と失敗を表示し、全転送後に失敗画像だけ再試行する", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  const api = await mockApi(page, { authenticated: true });
  await page.addInitScript(() => {
    (window as any).taskImageRequests = [];
    const send = XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.send = function (body) {
      (window as any).taskImageRequests.push(this);
      return send.call(this, body);
    };
  });
  let release!: () => void;
  const slowUpload = new Promise<void>((resolve) => { release = resolve; });
  let uploads = 0;
  await page.route("https://r2.example.test/signed-upload-*", async (route) => {
    if (route.request().method() !== "PUT") return route.fallback();
    uploads++;
    if (route.request().url().endsWith("-1")) return route.fulfill({ status: 503, headers: corsHeaders, body: "" });
    if (route.request().url().endsWith("-2")) {
      await slowUpload;
      return route.fulfill({ status: 200, headers: corsHeaders, body: "" });
    }
    return route.fallback();
  });
  await page.goto("/tasks/new");
  await page.getByLabel("タイトル", { exact: true }).fill("画像再試行テスト");
  await page.getByLabel("サブジェクト").click();
  await page.getByRole("option", { name: "数学" }).click();
  await page.getByLabel("期限", { exact: true }).click();
  await showOctober2099(page);
  await page.getByRole("button", { name: /2099年10月16日/ }).click();
  await page.getByRole("button", { name: "適用" }).click();
  await page.getByText("詳細を追加（任意）", { exact: true }).click();
  await page.locator('input[type="file"]').setInputFiles([
    { name: "failed.png", mimeType: "image/png", buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWQAAAABJRU5ErkJggg==", "base64") },
    { name: "slow.png", mimeType: "image/png", buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWQAAAABJRU5ErkJggg==", "base64") },
  ]);
  const attachments = page.locator('[data-slot="attachment"]');
  await expect(attachments.first()).toHaveAttribute("data-state", "idle");
  await expect(attachments.first().getByRole("status")).toHaveText("アップロード待ち");
  const submit = page.locator('form button[type="submit"]');
  await submit.click();
  await expect(attachments.first()).toHaveAttribute("data-state", "error");
  await expect(attachments.last()).toHaveAttribute("data-state", "uploading");
  await expect(submit).toBeDisabled();
  await expect(page.getByRole("button", { name: /画像を削除/ }).first()).toBeDisabled();
  await page.evaluate(() => {
    const request = (window as any).taskImageRequests[1] as XMLHttpRequest;
    request.upload.dispatchEvent(new ProgressEvent("progress", { lengthComputable: true, loaded: 1, total: 2 }));
  });
  await expect(attachments.last().getByRole("status")).toHaveText("アップロード中 · 50%");
  await expect(attachments.last().getByRole("progressbar")).toHaveAttribute("value", "50");
  await changeBrowserLanguages(page, ["en"]);
  await expect(attachments.last().getByRole("status")).toHaveText("Uploading · 50%");
  await expect(attachments.first().getByRole("status")).toContainText("Upload failed");
  await expect(submit).toBeDisabled();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await attachments.last().scrollIntoViewIfNeeded();
  await page.screenshot({ path: "test-results/image-upload-progress-mobile.png", fullPage: true });
  expect(api.tasks).toHaveLength(0);
  await page.evaluate(() => (window as any).taskImageRequests[1].upload.dispatchEvent(new ProgressEvent("load")));
  await expect(attachments.last()).toHaveAttribute("data-state", "processing");
  api.setImageStatus("processing");
  release();
  await expect(attachments.last()).toHaveAttribute("data-state", "optimizing");
  await expect(attachments.last().getByRole("status")).toHaveText("Optimizing image");
  expect(api.tasks).toHaveLength(0);
  await expect(submit).toBeDisabled();
  await changeBrowserLanguages(page, ["ja"]);
  await expect(attachments.last().getByRole("status")).toHaveText("画像を最適化中");
  await page.screenshot({ path: "test-results/image-optimization-mobile.png", fullPage: true });
  api.setImageStatus("ready");
  await expect(attachments.last()).toHaveAttribute("data-state", "done");
  await expect(submit).toBeEnabled();
  await submit.click();
  await expect(page).toHaveURL(/\/home$/);
  expect(uploads).toBe(3);
  expect(api.tasks).toHaveLength(1);
  expect(api.tasks[0].image_keys).toEqual([
    "task-images/1/550e8400-e29b-41d4-a716-000000000003",
    "task-images/1/550e8400-e29b-41d4-a716-000000000002",
  ]);
});

test("画像を編集保存中は入力と二重保存を防ぎ、失敗後に再試行できる", async ({ page }) => {
  const api = await mockApi(page, { authenticated: true });
  api.tasks.push({ id: 42, title: "画像編集中", subject_id: 1, deadline: "2099-10-15", is_completed: false });
  let release!: () => void;
  const response = new Promise<void>((resolve) => { release = resolve; });
  let uploads = 0;
  await page.route("https://r2.example.test/signed-upload-*", async (route) => {
    if (route.request().method() !== "PUT") return route.fallback();
    uploads++;
    if (uploads === 1) {
      await response;
      return route.fulfill({ status: 403, headers: corsHeaders, body: "" });
    }
    return route.fallback();
  });
  await page.goto("/home");
  await page.getByRole("button", { name: "アクション" }).click();
  await page.getByRole("button", { name: "編集", exact: true }).click();
  await page.locator('#ed-42-images').setInputFiles({ name: "edit.png", mimeType: "image/png", buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWQAAAABJRU5ErkJggg==", "base64") });
  const save = page.getByRole("button", { name: "保存", exact: true });
  await save.click();
  const attachment = page.locator('[data-slot="attachment"]');
  await expect(attachment).toHaveAttribute("data-state", "uploading");
  await expect(save).toBeDisabled();
  await expect(page.getByLabel("タイトル", { exact: true })).toBeDisabled();
  await expect(page.getByRole("button", { name: "キャンセル", exact: true })).toBeDisabled();
  await page.keyboard.press("ControlOrMeta+s");
  expect(uploads).toBe(1);
  await attachment.scrollIntoViewIfNeeded();
  await page.screenshot({ path: "test-results/image-upload-progress-edit.png", fullPage: true });
  release();
  await expect(attachment).toHaveAttribute("data-state", "error");
  await expect(attachment.getByRole("status")).toContainText("アップロードに失敗しました");
  await expect(save).toBeEnabled();
  await save.click();
  await expect(page.locator('#ed-42-images')).toHaveCount(0);
  expect(uploads).toBe(2);
  expect(api.tasks[0].image_keys).toHaveLength(1);
});

for (const [lang, width] of [["ja", 1280], ["en", 390]] as const) {
  test(`画像プレビュー・保存・コピー (${lang}, ${width}px)`, async ({ page, context }) => {
    await page.setViewportSize({ width, height: 800 });
    const api = await mockApi(page, { authenticated: true });
    await page.addInitScript((language) => {
      Object.defineProperty(navigator, "languages", { configurable: true, value: [language] });
    }, lang);
    const url = "https://r2.example.test/preview.png";
    const mimeType = lang === "ja" ? "image/png" : "image/webp";
    const data = await page.evaluate((mimeType) => {
      const canvas = document.createElement("canvas");
      canvas.width = 1600;
      canvas.height = 1200;
      canvas.getContext("2d")!.fillRect(0, 0, 1600, 1200);
      return canvas.toDataURL(mimeType).split(",")[1];
    }, mimeType);
    const imageResponse = { headers: corsHeaders, contentType: mimeType, body: Buffer.from(data, "base64") };
    await page.route(url, (route) => route.fulfill(imageResponse));
    // The first request in a new tab belongs to the context, before page routes attach.
    await context.route(url, (route) => route.fulfill(imageResponse));
    api.tasks.push({ id: 70, title: "Preview task", subject_id: 1, deadline: "2099-10-15", is_completed: false, image_urls: [url, url + "?broken"] });
    await page.goto("/home");
    const ja = lang === "ja";
    const trigger = page.getByRole("button", { name: ja ? "画像をプレビュー: Preview task - 画像 1" : "Preview image: Preview task - Image 1", exact: true });
    await trigger.focus();
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog");
    const zoomIn = dialog.getByRole("button", { name: ja ? "拡大" : "Zoom in", exact: true });
    const fit = dialog.getByRole("button", { name: ja ? "画面に合わせる" : "Fit to view" });
    const close = dialog.getByRole("button", { name: ja ? "閉じる" : "Close", exact: true });
    await expect(dialog.getByRole("img")).toBeVisible();
    await expect(page).toHaveURL(/\/home$/);
    const initialWidth = await dialog.getByRole("img").evaluate((el) => el.clientWidth);
    await expect(fit).toHaveAccessibleName(/^100% /);
    await zoomIn.click();
    await expect(fit).toHaveText("125%");
    await expect(fit).toHaveAccessibleName(/^125% /);
    await expect.poll(async () => Math.abs(await dialog.getByRole("img").evaluate((el) => el.clientWidth) - initialWidth * 1.25)).toBeLessThan(2);
    for (let i = 0; i < 11; i++) await zoomIn.click();
    await expect(zoomIn).toBeDisabled();
    const region = dialog.getByRole("region");
    expect(await region.evaluate((el) => el.scrollWidth > el.clientWidth && el.scrollHeight > el.clientHeight)).toBe(true);
    await region.evaluate((el) => { el.scrollLeft = el.scrollWidth; el.scrollTop = el.scrollHeight; });
    expect(await region.evaluate((el) => el.scrollLeft > 0 && el.scrollTop > 0)).toBe(true);
    await fit.click();
    await dialog.getByRole("button", { name: ja ? "縮小" : "Zoom out", exact: true }).click();
    await expect(fit).toHaveText("75%");
    await expect(fit).toHaveAccessibleName(/^75% /);
    for (let i = 0; i < 2; i++) await dialog.getByRole("button", { name: ja ? "縮小" : "Zoom out", exact: true }).click();
    await expect(dialog.getByRole("button", { name: ja ? "縮小" : "Zoom out", exact: true })).toBeDisabled();
    await fit.click();
    const downloadPromise = page.waitForEvent("download");
    await dialog.getByRole("button", { name: ja ? "ダウンロード" : "Download", exact: true }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toBe(`task-70-1.${ja ? "png" : "webp"}`);
    expect(await download.failure()).toBeNull();
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await dialog.getByRole("button", { name: ja ? "画像をコピー" : "Copy image", exact: true }).click();
    await expect(dialog.getByRole("status")).toHaveText(ja ? "コピーしました" : "Copied");
    expect(await page.evaluate(async () => (await (await navigator.clipboard.read())[0].getType("image/png")).size)).toBeGreaterThan(100);
    const popupPromise = page.waitForEvent("popup");
    await dialog.getByRole("link", { name: ja ? "新しいタブで開く" : "Open in new tab" }).click();
    const popup = await popupPromise;
    await expect(popup).toHaveURL(url);
    await popup.close();
    await page.screenshot({ path: `test-results/image-preview-${lang}.png` });
    expect(await dialog.evaluate((el) => el.getBoundingClientRect().right <= innerWidth)).toBe(true);
    await page.keyboard.press("Escape");
    await expect(dialog).not.toBeVisible();
    await expect(trigger).toBeFocused();
    await trigger.click();
    await expect(fit).toHaveText("100%");
    await close.click();
    await expect(dialog).not.toBeVisible();
    await trigger.click();
    await page.locator('[data-slot="dialog-overlay"]').click({ position: { x: 2, y: 2 } });
    await expect(dialog).not.toBeVisible();
    expect(api.tasks[0].is_completed).toBe(false);
    const second = page.getByRole("button", { name: ja ? "画像をプレビュー: Preview task - 画像 2" : "Preview image: Preview task - Image 2", exact: true });
    await second.click();
    await expect(dialog.getByRole("alert")).toBeVisible();
    await close.click();
    await expect(second).toBeFocused();
  });
}

test("画像取得・コピー失敗とコピー非対応をプレビュー内に表示する", async ({ page }) => {
  const api = await mockApi(page, { authenticated: true });
  const url = "https://r2.example.test/error.png";
  let failFetch = false;
  await page.route(url, (route) => route.fulfill(failFetch
    ? { status: 403, headers: corsHeaders, body: "expired" }
    : { headers: corsHeaders, contentType: "image/png", body: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWQAAAABJRU5ErkJggg==", "base64") }));
  api.tasks.push({ id: 71, title: "Error image", subject_id: 1, deadline: "2099-10-15", is_completed: false, image_urls: [url] });
  await page.goto("/home");
  const trigger = page.getByRole("button", { name: "画像をプレビュー: Error image - 画像 1", exact: true });
  await trigger.click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("img")).toBeVisible();
  failFetch = true;
  await dialog.getByRole("button", { name: "ダウンロード", exact: true }).click();
  await expect(dialog.getByRole("status")).toContainText("ダウンロードできませんでした");
  await page.evaluate(() => Object.defineProperty(navigator.clipboard, "write", { configurable: true, value: () => Promise.reject(new Error("Permission denied")) }));
  await dialog.getByRole("button", { name: "画像をコピー", exact: true }).click();
  await expect(dialog.getByRole("status")).toContainText("画像をコピーできませんでした");
  await page.keyboard.press("Escape");
  await page.evaluate(() => Object.defineProperty(window, "ClipboardItem", { configurable: true, value: undefined }));
  await trigger.click();
  await expect(dialog.getByRole("button", { name: "画像をコピー", exact: true })).toBeDisabled();
  await expect(dialog.getByRole("status")).toContainText("このブラウザーは画像コピーに対応していません");
  expect(api.tasks[0].is_completed).toBe(false);
});

test("ユーザー管理の前後ページは移動できるときだけ操作できる", async ({ page }) => {
  const api = await mockApi(page, { admin: true, authenticated: true });
  await page.goto("/admin/users/");
  const previous = page.getByRole("link", { name: "前のページ" });
  const next = page.getByRole("link", { name: "次のページ" });
  await expect(page.getByText("2 件中 1–2 を表示")).toBeVisible();
  await expect(previous).toBeDisabled();
  await expect(next).toBeDisabled();
  await expect(previous).toHaveAttribute("tabindex", "-1");
  await expect(next).toHaveAttribute("tabindex", "-1");

  for (let id = 4; id <= 42; id++) {
    api.users.push({ ...api.users[1], id, email: `user-${id}@example.test` });
  }
  await page.reload();
  await expect(page.getByText("41 件中 1–20 を表示")).toBeVisible();
  await expect(previous).toBeDisabled();
  await expect(next).toBeEnabled();
  await page.getByRole("button", { name: "操作", exact: true }).last().focus();
  await page.keyboard.press("Tab");
  await expect(next).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByText("41 件中 21–40 を表示")).toBeVisible();
  await expect(previous).toBeEnabled();
  await expect(next).toBeEnabled();
  await next.press("Enter");
  await expect(page.getByText("41 件中 41–41 を表示")).toBeVisible();
  await expect(next).toBeDisabled();
  await previous.press("Enter");
  await expect(page.getByText("41 件中 21–40 を表示")).toBeVisible();
});

for (const width of [1280, 390]) {
  test(`ユーザー一覧をキーボードで並べ替えられる (${width}px)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await mockApi(page, { admin: true, authenticated: true });
    await page.goto("/admin/users/");
    await expect(page.getByRole("cell", { name: "active@example.test" })).toBeVisible();
    await page.getByRole("button", { name: "検索", exact: true }).focus();
    for (const name of ["ID", "メール", "表示名"]) {
      await page.keyboard.press("Tab");
      const header = page.getByRole("columnheader", { name, exact: true });
      await expect(header.getByRole("button", { name, exact: true })).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(header).toHaveAttribute("aria-sort", "ascending");
      await page.keyboard.press("Space");
      await expect(header).toHaveAttribute("aria-sort", "descending");
      await page.keyboard.press("Enter");
      await expect(header).not.toHaveAttribute("aria-sort");
    }
  });

  test(`ユーザー追加・編集のラベルが読み取れ、表示名を連続入力できる (${width}px)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await mockApi(page, { admin: true, authenticated: true });
    await page.goto("/admin/users/");
    const dialog = page.getByRole("dialog");
    const email = dialog.getByRole("textbox", { name: "メール", exact: true });
    const name = dialog.getByRole("textbox", { name: "表示名", exact: true });
    const language = dialog.getByRole("combobox", { name: "表示言語", exact: true });
    await page.getByRole("button", { name: "ユーザー追加" }).click();
    await expect(email).toBeVisible();
    await expect(name).toBeVisible();
    await expect(language).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    const active = page.getByRole("row").filter({ hasText: "active@example.test" });
    await active.getByRole("button", { name: "操作" }).click();
    await page.getByRole("menuitem", { name: "編集", exact: true }).click();
    await expect(email).toBeFocused();
    await expect(email).toHaveValue("active@example.test");
    await expect(language).toBeVisible();
    await name.clear();
    await name.pressSequentially("abc");
    await expect(name).toBeFocused();
    await expect(name).toHaveValue("abc");
    await page.keyboard.press("Escape");
    await expect(active.getByRole("button", { name: "操作" })).toBeFocused();
  });

  test(`カスタムロールとブロックの入力欄に表示ラベルが付く (${width}px)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await mockApi(page, { admin: true, authenticated: true });
    await page.goto("/admin/users/");
    const active = page.getByRole("row").filter({ hasText: "active@example.test" });
    const dialog = page.getByRole("dialog");
    const trigger = active.getByRole("button", { name: "操作" });
    await trigger.press("Enter");
    await expect(page.getByRole("menu")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(trigger).toBeFocused();
    for (const [action, label] of [
      ["カスタムロール追加", "ロール名"],
      ["カスタムロール削除", "ロール名"],
      ["ブロック", "理由（任意）"],
    ]) {
      await trigger.press("Enter");
      await page.getByRole("menuitem", { name: action, exact: true }).press("Enter");
      const field = dialog.getByRole("textbox", { name: label, exact: true });
      await expect(field).toBeFocused();
      await page.keyboard.press("Tab");
      await expect(dialog.getByRole("button").first()).toBeFocused();
      await dialog.getByText(label, { exact: true }).click();
      await expect(field).toBeFocused();
      await field.fill("test");
      await expect(field).toHaveValue("test");
      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
      await expect(trigger).toBeFocused();
    }
  });

  test(`ユーザー削除の方式と確認ボタンが連動する (${width}px)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await mockApi(page, { admin: true, authenticated: true });
    await page.goto("/admin/users/");
    const dialog = page.getByRole("dialog", { name: "ユーザー削除" });
    const methods = dialog.getByRole("group", { name: "削除方法" });
    const soft = methods.getByRole("radio", { name: "ソフト削除" });
    const hard = methods.getByRole("radio", { name: "物理削除" });
    const confirmation = dialog.getByRole("textbox", { name: "確認のため「削除」と入力" });
    const active = page.getByRole("row").filter({ hasText: "active@example.test" });
    await active.getByRole("button", { name: "操作" }).click();
    await page.getByRole("menuitem", { name: "削除…", exact: true }).click();
    await expect(soft).toBeChecked();
    await confirmation.fill("削除");
    await expect(dialog.getByRole("button", { name: "ソフト削除する" })).toBeEnabled();
    await soft.press("ArrowRight");
    await expect(hard).toBeChecked();
    await expect(soft).not.toBeChecked();
    await expect(confirmation).toHaveValue("");
    await expect(dialog.getByRole("button", { name: "物理削除する" })).toBeDisabled();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(active.getByRole("button", { name: "操作" })).toBeFocused();
    const deleted = page.getByRole("row").filter({ hasText: "deleted@example.test" });
    await deleted.getByRole("button", { name: "操作" }).click();
    await page.getByRole("menuitem", { name: "物理削除…", exact: true }).click();
    await expect(soft).toBeDisabled();
    await expect(hard).toBeChecked();
  });

  test(`削除済みユーザーを確認して復元できる (${width}px)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    const api = await mockApi(page, { admin: true, authenticated: true });
    await page.goto("/admin/users/");
    const deleted = page.getByRole("row").filter({ hasText: "deleted@example.test" });
    const active = page.getByRole("row").filter({ hasText: "active@example.test" });
    await expect(deleted.getByRole("cell", { name: "削除済み", exact: true })).toBeVisible();
    await active.getByRole("button", { name: "操作", exact: true }).click();
    await expect(page.getByRole("menuitem", { name: "復元…", exact: true })).toHaveCount(0);
    await page.keyboard.press("Escape");
    await deleted.getByRole("button", { name: "操作", exact: true }).click();
    await page.getByRole("menuitem", { name: "復元…", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "ユーザーを復元", exact: true });
    await expect(dialog).toContainText("再ログインが必要");
    await dialog.getByRole("button", { name: "キャンセル", exact: true }).click();
    await expect(deleted.getByRole("button", { name: "操作" })).toBeFocused();
    expect(api.restoredIds).toEqual([]);
    await deleted.getByRole("button", { name: "操作", exact: true }).click();
    await page.getByRole("menuitem", { name: "復元…", exact: true }).click();
    await dialog.getByRole("button", { name: "復元", exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(deleted.getByRole("cell", { name: "有効", exact: true })).toBeVisible();
    await expect(deleted.getByRole("cell", { name: "Yes", exact: true })).toBeVisible();
    expect(api.restoredIds).toEqual([2]);
  });
}

test("復元の同期失敗時は削除済み表示と再試行を維持する", async ({ page }) => {
  const api = await mockApi(page, { admin: true, authenticated: true, failRestore: true });
  await page.goto("/admin/users/");
  const deleted = page.getByRole("row").filter({ hasText: "deleted@example.test" });
  await deleted.getByRole("button", { name: "操作", exact: true }).click();
  await page.getByRole("menuitem", { name: "復元…", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "ユーザーを復元", exact: true });
  await dialog.getByRole("button", { name: "復元", exact: true }).click();
  await expect(page.getByText("復元に失敗しました", { exact: true })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "復元", exact: true })).toBeEnabled();
  await dialog.getByRole("button", { name: "キャンセル", exact: true }).click();
  await expect(deleted.getByRole("cell", { name: "削除済み", exact: true })).toBeVisible();
  expect(api.restoredIds).toEqual([2]);
});

for (const width of [1280, 390]) {
  test(`管理者が通知方法と通知の種類を個別に変更できる (${width}px)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    const api = await mockApi(page, { admin: true, authenticated: true });
    await page.goto("/admin/users/");
    const row = page.getByRole("row").filter({ hasText: "active@example.test" });
    const open = async () => {
      await row.getByRole("button", { name: "操作" }).click();
      await page.getByRole("menuitem", { name: "通知設定" }).click();
    };
    const dialog = page.getByRole("dialog", { name: "通知設定" });
    const email = dialog.getByRole("switch", { name: "メール通知" });
    const task = dialog.getByRole("switch", { name: "期限が近い課題" });
    const morning = dialog.getByRole("switch", { name: "朝の通知" });
    const close = dialog.getByRole("button", { name: "閉じる" });
    await open();
    await expect(dialog.getByText("端末未登録")).toBeVisible();
    await expect(dialog.getByText("変更は操作ごとにすぐ保存されます。", { exact: true })).toHaveCount(0);
    await expect(dialog.getByText("本人のブラウザーで設定", { exact: false })).toBeVisible();
    await expect(dialog.getByText("登録データを手動で追加")).toBeHidden();
    const screenshotDir = process.env.TASKLY_NOTIFICATION_SCREENSHOTS;
    if (screenshotDir) await page.screenshot({ path: `${screenshotDir}/notification-empty-${width}.png`, animations: "disabled" });
    await close.click();
    await expect(row.getByRole("button", { name: "操作" })).toBeFocused();

    api.notificationDevices.push(
      { id: 5, platform: "WEBPUSH", name: "Chrome / Windows", is_enabled: true, updated_at: "2026-12-19T08:12:00Z" },
      { id: 6, platform: "WEBPUSH", name: "Safari / iPhone", is_enabled: false, updated_at: "2026-12-18T11:05:00Z" },
    );
    await open();
    await expect(dialog.getByText("1 / 2 台有効")).toBeVisible();
    const chrome = dialog.getByRole("switch", { name: "Chrome / Windows（ID 5）の通知" });
    const safari = dialog.getByRole("switch", { name: "Safari / iPhone（ID 6）の通知" });
    if (screenshotDir) await page.screenshot({ path: `${screenshotDir}/notification-devices-${width}.png`, animations: "disabled" });
    await email.focus();
    await page.keyboard.press("Space");
    await expect(email).not.toBeChecked();
    await expect(chrome).toBeChecked();
    await expect(safari).not.toBeChecked();
    await expect.poll(() => api.notificationChanges).toEqual([{ id: 3, em: false }]);
    await morning.click();
    await expect(morning).not.toBeChecked();
    await task.click();
    await expect(morning).toBeDisabled();
    await expect(morning).not.toBeChecked();
    await task.click();
    await expect(morning).toBeEnabled();
    await expect(morning).not.toBeChecked();
    await safari.click();
    await expect(dialog.getByText("2 / 2 台有効")).toBeVisible();
    await dialog.getByRole("button", { name: "すべて無効" }).click();
    await expect(dialog.getByText("0 / 2 台有効")).toBeVisible();
    await expect(dialog.getByText("有効な配信方法がありません。")).toBeVisible();
    await dialog.getByRole("button", { name: "Safari / iPhone（ID 6）を削除" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "キャンセル" }).click();
    await expect(safari).toBeVisible();
    await dialog.getByRole("button", { name: "Safari / iPhone（ID 6）を削除" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "削除", exact: true }).click();
    await expect(safari).toHaveCount(0);
    await close.click();
    await open();
    await expect(email).not.toBeChecked();
    await expect(morning).not.toBeChecked();
    await expect(chrome).not.toBeChecked();
    await expect(safari).toHaveCount(0);
    await close.click();
    if (width === 1280) {
      await page.emulateMedia({ colorScheme: "dark" });
      await page.reload();
      await open();
      await expect(dialog.getByText("0 / 1 台有効")).toBeVisible();
      await expect(page.locator("html")).toHaveCSS("color-scheme", "dark");
      if (screenshotDir) await page.screenshot({ path: `${screenshotDir}/notification-dark.png`, animations: "disabled" });
      await close.click();
    }
  });
}

test("管理者の通知設定は読み込みと変更の失敗後に再試行できる", async ({ page }) => {
  const api = await mockApi(page, { admin: true, authenticated: true });
  await page.goto("/admin/users/");
  api.setFailNotificationLoad(true);
  await page.getByRole("row").filter({ hasText: "active@example.test" }).getByRole("button", { name: "操作" }).click();
  await page.getByRole("menuitem", { name: "通知設定" }).click();
  const dialog = page.getByRole("dialog", { name: "通知設定" });
  await expect(dialog.getByText("通知設定を読み込めませんでした。", { exact: false })).toBeVisible();
  api.setFailNotificationLoad(false);
  await dialog.getByRole("button", { name: "再読み込み" }).click();
  const email = dialog.getByRole("switch", { name: "メール通知" });
  await expect(email).toBeChecked();
  api.setFailNotificationChange(true);
  await email.click();
  await expect(dialog.getByText("変更を保存できませんでした。", { exact: false })).toBeVisible();
  await expect(email).toBeChecked();
  api.setFailNotificationChange(false);
  await email.click();
  await expect(email).not.toBeChecked();
});


test("管理者の通知設定は応答前に反映し、連続した変更を順番に保存する", async ({ page }) => {
  const api = await mockApi(page, { admin: true, authenticated: true });
  api.notificationDevices.push(
    { id: 5, platform: "WEBPUSH", name: "Chrome", is_enabled: true, updated_at: "2026-12-19T08:12:00Z" },
    { id: 6, platform: "WEBPUSH", name: "Safari", is_enabled: false, updated_at: "2026-12-18T11:05:00Z" },
  );
  await page.goto("/admin/users/");
  await page.getByRole("row").filter({ hasText: "active@example.test" }).getByRole("button", { name: "操作" }).click();
  await page.getByRole("menuitem", { name: "通知設定" }).click();
  const dialog = page.getByRole("dialog", { name: "通知設定" });
  const email = dialog.getByRole("switch", { name: "メール通知" });
  const task = dialog.getByRole("switch", { name: "期限が近い課題" });
  const morning = dialog.getByRole("switch", { name: "朝の通知" });
  const safari = dialog.getByRole("switch", { name: "Safari（ID 6）の通知" });
  const close = dialog.getByRole("button", { name: "閉じる" });
  await expect(email).toBeChecked();
  const first = api.holdNextNotificationChange();
  await email.click();
  try {
    await first.requestStarted;
    await expect(email).not.toBeChecked();
    expect(api.notificationSettings.email_enabled).toBe(true);
    await email.click();
    await expect(email).toBeChecked();
    await task.click();
    await expect(task).not.toBeChecked();
    await expect(morning).toBeDisabled();
    await dialog.getByRole("button", { name: "すべて有効" }).click();
    await expect(dialog.getByText("2 / 2 台有効")).toBeVisible();
    await safari.click();
    await expect(dialog.getByText("1 / 2 台有効")).toBeVisible();
    expect(api.notificationChanges).toEqual([]);
  } finally {
    first.finish(true);
  }
  await expect(dialog.getByText("変更を反映中…", { exact: true })).toHaveCount(0);
  expect(api.notificationChanges).toEqual([
    { id: 3, em: false }, { id: 3, em: true }, { id: 3, tp: "TASK", en: false },
    { id: 3, wp: true }, { id: 6, en: false },
  ]);
  await expect(email).toBeChecked();
  await expect(task).not.toBeChecked();
  await expect(safari).not.toBeChecked();

  const failed = api.holdNextNotificationChange();
  await email.click();
  try {
    await failed.requestStarted;
    await expect(email).not.toBeChecked();
    await task.click();
    await expect(task).toBeChecked();
  } finally {
    failed.finish(false);
  }
  await expect(dialog.getByText("変更を反映中…", { exact: true })).toHaveCount(0);
  await expect(email).toBeChecked();
  await expect(task).toBeChecked();
  await expect(dialog.getByText("変更を保存できませんでした。", { exact: false })).toBeVisible();
  expect(api.notificationSettings.email_enabled).toBe(true);
  expect(api.notificationSettings.types.TASK).toBe(true);

  const closing = api.holdNextNotificationChange();
  await email.click();
  try {
    await closing.requestStarted;
    await close.click();
    await expect(dialog).toBeHidden();
    await page.getByRole("row").filter({ hasText: "active@example.test" }).getByRole("button", { name: "操作" }).click();
    await page.getByRole("menuitem", { name: "通知設定" }).click();
    await expect(dialog.getByText("通知設定を読み込み中…")).toBeVisible();
    expect(api.notificationSettings.email_enabled).toBe(true);
  } finally {
    closing.finish(true);
  }
  await expect(email).not.toBeChecked();
  expect(api.notificationSettings.email_enabled).toBe(false);
});
