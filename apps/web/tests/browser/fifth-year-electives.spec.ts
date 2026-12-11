import { expect, test, type Page } from "@playwright/test";

test.use({ serviceWorkers: "block" });

async function mockSession(page: Page, account: () => number | null, agreed = true) {
  await page.route("**/graphql", async (route) => {
    const headers = {
      "Access-Control-Allow-Origin": new URL(page.url()).origin,
      "Access-Control-Allow-Credentials": "true",
      "Access-Control-Allow-Headers": "Content-Type, X-Client-Platform",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
    };
    if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers });
    const id = account();
    await route.fulfill({
      headers, status: id ? 200 : 401,
      json: id ? { data: { me: { id, is_agreed_policies: agreed } } } : { errors: [{ message: "unauthorized" }] },
    });
  });
}

test("希望順位と開講枠を反映し、履修プランをアカウント別に復元する", async ({ page }) => {
  let account = 1;
  await mockSession(page, () => account);
  await page.addInitScript(() => localStorage.setItem("display_lang", "ja"));
  await page.goto("/fifth-year-electives?entry=menu-test");
  await expect(page.getByRole("heading", { name: "履修プラン" })).toBeVisible();
  const menu = page.getByRole("button", { name: "Open user menu" });
  const plannerLink = page.getByRole("menuitem", { name: "5年次の選択科目" });
  await expect(async () => {
    if (await menu.getAttribute("aria-expanded") === "false") await menu.click();
    await expect(plannerLink).toBeVisible({ timeout: 500 });
  }).toPass();
  await plannerLink.click();
  await expect(page).toHaveURL(/\/fifth-year-electives$/);

  await page.getByLabel("第1希望", { exact: true }).first().click();
  await page.getByRole("option", { name: "経済学" }).click();
  await page.getByLabel("第2希望", { exact: true }).first().click();
  await page.getByRole("option", { name: "哲学" }).click();
  await expect(page.getByRole("progressbar", { name: "一般選択" })).toHaveAttribute("value", "1");
  await expect(page.getByText("第2希望 哲学")).toBeVisible();

  await page.getByRole("button", { name: "専門選択", exact: true }).click();
  await page.getByRole("button", { name: "データ通信工学を追加" }).click();
  await page.getByRole("button", { name: "他学科開放", exact: true }).click();
  await expect(page.getByRole("button", { name: "構造解析学Ⅰを追加" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "データ通信工学を外す" })).toBeVisible();
  await page.getByRole("button", { name: "建築学概論を追加" }).click();
  await expect(page.getByText("今回のフォーム対象は3単位です。", { exact: false })).toBeVisible();
  await expect(page.getByRole("progressbar", { name: "選択合計" })).toHaveAttribute("value", "4");

  await page.reload();
  await expect(page.getByRole("progressbar", { name: "選択合計" })).toHaveAttribute("value", "4");
  await page.getByRole("button", { name: "データ通信工学を履修プランから外す" }).click();
  await expect(page.getByRole("progressbar", { name: "選択合計" })).toHaveAttribute("value", "2");
  await expect(page.getByRole("link", { name: /受講申請フォーム/ })).toHaveAttribute("href", "https://forms.cloud.microsoft/r/RTYHD6zzyV");

  account = 2;
  await page.reload();
  await expect(page.getByRole("progressbar", { name: "選択合計" })).toHaveAttribute("value", "0");
});

test("スマートフォンでシラバスの年度と授業の概要を表示する", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockSession(page, () => 1);
  await page.goto("/fifth-year-electives");
  const trigger = page.getByRole("button", { name: "経済学の詳細" });
  await trigger.click();
  const dialog = page.getByRole("dialog", { name: "経済学" });
  await expect(dialog.getByText(/令和8年度/)).toBeVisible();
  await expect(dialog.getByText(/経済政策/)).toBeVisible();
  await expect(dialog.getByRole("link", { name: /公式シラバス/ })).toHaveAttribute("href", /school_id=16.*subject_id=0098/);
  await page.keyboard.press("Escape");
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
