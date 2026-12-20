import * as React from "react";
import { Bell, ChevronDown, Mail, Monitor, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@/components/ui/dialog";
import {
	AlertDialog,
	AlertDialogAction,
	AlertDialogCancel,
	AlertDialogContent,
	AlertDialogDescription,
	AlertDialogFooter,
	AlertDialogHeader,
	AlertDialogTitle,
	AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import {
	type AdminUser,
	type Device,
	type NotificationType,
	createDevice,
	deleteDevice,
	loadNotificationSettings,
	saveNotificationChannels,
	saveNotificationType,
	updateDeviceEnabled,
} from "@/features/admin-users/api";

type Settings = Awaited<ReturnType<typeof loadNotificationSettings>>;

function SettingSwitch({
	label,
	description,
	...props
}: React.ComponentProps<typeof Switch> & {
	label: string;
	description?: string;
}) {
	const id = React.useId();
	return (
		<div className="flex min-h-14 items-center gap-3 px-3 py-2.5">
			<div className="min-w-0 flex-1">
				<label htmlFor={id} className="block cursor-pointer font-medium">
					{label}
				</label>
				{description && (
					<p
						id={`${id}-description`}
						className="mt-0.5 text-xs leading-relaxed text-muted-foreground"
					>
						{description}
					</p>
				)}
			</div>
			<span
				aria-hidden="true"
				className="shrink-0 text-xs text-muted-foreground"
			>
				{props.checked ? "有効" : "無効"}
			</span>
			<Switch
				id={id}
				aria-describedby={description ? `${id}-description` : undefined}
				{...props}
			/>
		</div>
	);
}

const platformNames: Record<string, string> = {
	EMAIL: "メール",
	WEBPUSH: "Web Push",
	IOS: "iOS（将来拡張用）",
	ANDROID: "Android（将来拡張用）",
};

export default function AdminNotificationSettings({
	user,
	onClose,
	onCloseAutoFocus,
}: {
	user: AdminUser;
	onClose: () => void;
	onCloseAutoFocus: () => void;
}) {
	const [settings, setSettings] = React.useState<Settings | null>(null);
	const [loading, setLoading] = React.useState(true);
	const [saving, setSaving] = React.useState(false);
	const [error, setError] = React.useState("");
	const [status, setStatus] = React.useState("");
	const [platform, setPlatform] = React.useState("WEBPUSH");
	const [name, setName] = React.useState("");
	const [payload, setPayload] = React.useState("");
	const [enabled, setEnabled] = React.useState(true);
	const [attempt, setAttempt] = React.useState(0);

	React.useEffect(() => {
		let active = true;
		setLoading(true);
		setError("");
		loadNotificationSettings(user.id)
			.then((data) => {
				if (active) setSettings(data);
			})
			.catch(() => {
				if (active)
					setError("通知設定を読み込めませんでした。再読み込みしてください。");
			})
			.finally(() => {
				if (active) setLoading(false);
			});
		return () => {
			active = false;
		};
	}, [user.id, attempt]);

	async function change(operation: () => Promise<unknown>, success: string) {
		if (saving) return;
		setSaving(true);
		setError("");
		setStatus("");
		try {
			await operation();
			setStatus(success);
		} catch {
			setError(
				"変更を保存できませんでした。現在の設定を確認して、もう一度お試しください。",
			);
		}
		try {
			// Load the server's state even if the request failed after being sent.
			setSettings(await loadNotificationSettings(user.id));
		} catch {
			setSettings(null);
			setStatus("");
			setError("最新の設定を確認できませんでした。再読み込みしてください。");
		} finally {
			setSaving(false);
		}
	}

	function changeType(type: NotificationType, next: boolean) {
		return change(
			() => saveNotificationType(user.id, type, next),
			"通知の種類を更新しました",
		);
	}

	function addDevice(event: React.SubmitEvent<HTMLFormElement>) {
		event.preventDefault();
		if (payload.trim()) {
			try {
				JSON.parse(payload);
			} catch {
				setError("登録データは有効なJSON形式で入力してください。");
				return;
			}
		}
		void change(async () => {
			await createDevice(user.id, {
				platform,
				name: name.trim() || undefined,
				payload: payload.trim() || undefined,
				enabled,
			});
			setPlatform("WEBPUSH");
			setName("");
			setPayload("");
			setEnabled(true);
		}, "登録データを追加しました");
	}

	const devices = settings?.adminUserDevices ?? [];
	const pushDevices = devices.filter((device) => device.platform === "WEBPUSH");
	const enabledCount = pushDevices.filter((device) => device.is_enabled).length;
	const otherDevices = devices.filter(
		(device) => device.platform !== "WEBPUSH",
	);
	const prefs = settings?.adminUserNotificationTypePrefs;
	const emailEnabled = settings?.adminUserNotificationSettings.email_enabled;

	function deviceRow(device: Device) {
		const label =
			device.name || platformNames[device.platform] || device.platform;
		return (
			<li key={device.id} className="flex items-center gap-2 px-3 py-3">
				<div className="min-w-0 flex-1">
					<p className="break-words font-medium">{label}</p>
					<p className="mt-0.5 text-xs text-muted-foreground">
						{platformNames[device.platform] || device.platform} · ID {device.id}
					</p>
					<p className="mt-0.5 text-xs text-muted-foreground">
						更新 {new Date(device.updated_at).toLocaleString("ja-JP")}
					</p>
				</div>
				<div className="flex shrink-0 flex-col items-center gap-1">
					<Switch
						aria-label={`${label}（ID ${device.id}）の通知`}
						checked={device.is_enabled}
						disabled={saving}
						onCheckedChange={(next) =>
							change(
								() => updateDeviceEnabled(device.id, next),
								"端末設定を更新しました",
							)
						}
					/>
					<span aria-hidden="true" className="text-xs text-muted-foreground">
						{device.is_enabled ? "有効" : "無効"}
					</span>
				</div>
				<AlertDialog>
					<AlertDialogTrigger asChild>
						<Button
							variant="ghost"
							size="icon-lg"
							className="text-destructive"
							disabled={saving}
							aria-label={`${label}（ID ${device.id}）を削除`}
							title="登録データを削除"
						>
							<Trash2 aria-hidden="true" />
						</Button>
					</AlertDialogTrigger>
					<AlertDialogContent>
						<AlertDialogHeader>
							<AlertDialogTitle>
								通知端末の登録を削除しますか？
							</AlertDialogTitle>
							<AlertDialogDescription className="break-words">
								{label}（ID {device.id}
								）の設定データを削除します。ブラウザーで通知を利用する場合は、本人の端末で再設定が必要です。
							</AlertDialogDescription>
						</AlertDialogHeader>
						<AlertDialogFooter>
							<AlertDialogCancel>キャンセル</AlertDialogCancel>
							<AlertDialogAction
								onClick={() =>
									change(
										() => deleteDevice(device.id),
										"登録データを削除しました",
									)
								}
							>
								削除
							</AlertDialogAction>
						</AlertDialogFooter>
					</AlertDialogContent>
				</AlertDialog>
			</li>
		);
	}

	return (
		<Dialog
			open
			onOpenChange={(open) => {
				if (!open && !saving) onClose();
			}}
		>
			<DialogContent
				onCloseAutoFocus={(event) => {
					event.preventDefault();
					onCloseAutoFocus();
				}}
				showCloseButton={false}
				className="flex max-h-[calc(100dvh-2rem)] flex-col gap-0 p-0 sm:max-w-3xl"
			>
				<DialogHeader className="shrink-0 border-b px-5 py-4 sm:px-6 sm:py-5">
					<DialogTitle className="text-lg font-semibold">通知設定</DialogTitle>
					<DialogDescription className="break-words">
						{user.display_name ? `${user.display_name} · ` : ""}
						{user.email}
					</DialogDescription>
				</DialogHeader>
				<div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-5 sm:px-6">
					{loading && (
						<p role="status" className="py-8 text-center text-muted-foreground">
							通知設定を読み込み中…
						</p>
					)}
					{!loading && !settings && (
						<div className="space-y-3 py-4">
							<p role="alert" className="text-destructive">
								{error}
							</p>
							<Button
								variant="outline"
								onClick={() => setAttempt((value) => value + 1)}
							>
								再読み込み
							</Button>
						</div>
					)}
					{settings && prefs && (
						<>
							{(user.is_blocked || user.is_deleted) && (
								<p className="rounded-lg border bg-muted/50 p-3 text-sm">
									このユーザーは{user.is_deleted ? "削除済み" : "ブロック中"}
									のため、通知の配信対象外です。
								</p>
							)}
							<div className="grid items-start gap-5 sm:grid-cols-2">
								<section
									aria-labelledby="admin-notification-methods"
									className="min-w-0 space-y-2.5"
								>
									<h3
										id="admin-notification-methods"
										className="flex items-center gap-2 font-semibold"
									>
										<Mail
											className="size-4 text-muted-foreground"
											aria-hidden="true"
										/>{" "}
										配信方法
									</h3>
									<div className="rounded-xl border">
										<SettingSwitch
											label="メール通知"
											description="登録メールアドレスに配信"
											checked={emailEnabled}
											disabled={saving}
											onCheckedChange={(next) =>
												change(
													() => saveNotificationChannels(user.id, next),
													"メール通知を更新しました",
												)
											}
										/>
										<div className="space-y-3 border-t p-3">
											<div className="flex flex-wrap items-center justify-between gap-2">
												<h4 className="font-medium">
													Web Push（ブラウザー通知）
												</h4>
												<Badge
													variant={enabledCount > 0 ? "default" : "secondary"}
												>
													{pushDevices.length
														? `${enabledCount} / ${pushDevices.length} 台有効`
														: "端末未登録"}
												</Badge>
											</div>
											{pushDevices.length === 0 ? (
												<div className="flex items-start gap-2 rounded-lg bg-muted/50 p-3 text-xs leading-relaxed text-muted-foreground">
													<Monitor
														className="mt-0.5 size-4 shrink-0"
														aria-hidden="true"
													/>
													<p>
														通知端末がありません。本人のブラウザーで設定 →
														通知設定からWeb Pushを有効にすると登録されます。
													</p>
												</div>
											) : (
												<>
													<p className="text-xs leading-relaxed text-muted-foreground">
														端末ごとに通知を切り替えられます。受信にはブラウザーの通知許可と有効な購読も必要です。
													</p>
													<ul
														aria-label="Web Push端末"
														className="divide-y rounded-lg border"
													>
														{pushDevices.map(deviceRow)}
													</ul>
													{pushDevices.length > 1 && (
														<div className="flex flex-wrap gap-2">
															<Button
																variant="outline"
																size="sm"
																disabled={
																	saving || enabledCount === pushDevices.length
																}
																onClick={() =>
																	change(
																		() =>
																			saveNotificationChannels(
																				user.id,
																				undefined,
																				true,
																			),
																		"全Web Push端末を有効にしました",
																	)
																}
															>
																すべて有効
															</Button>
															<Button
																variant="outline"
																size="sm"
																disabled={saving || enabledCount === 0}
																onClick={() =>
																	change(
																		() =>
																			saveNotificationChannels(
																				user.id,
																				undefined,
																				false,
																			),
																		"全Web Push端末を無効にしました",
																	)
																}
															>
																すべて無効
															</Button>
														</div>
													)}
												</>
											)}
										</div>
									</div>
								</section>
								<section
									aria-labelledby="admin-notification-types"
									className="min-w-0 space-y-2.5"
								>
									<h3
										id="admin-notification-types"
										className="flex items-center gap-2 font-semibold"
									>
										<Bell
											className="size-4 text-muted-foreground"
											aria-hidden="true"
										/>{" "}
										通知の種類
									</h3>
									<div className="divide-y rounded-xl border">
										<div>
											<SettingSwitch
												label="期限が近い課題"
												description="対象の課題を朝・夕方にお知らせ"
												checked={prefs.TASK}
												disabled={saving}
												onCheckedChange={(next) => changeType("TASK", next)}
											/>
											<div className="mx-3 mb-3 divide-y rounded-lg bg-muted/50">
												<SettingSwitch
													label="朝の通知"
													description="7:00（日本時間）"
													checked={prefs.TASK_MORNING}
													disabled={saving || !prefs.TASK}
													onCheckedChange={(next) =>
														changeType("TASK_MORNING", next)
													}
												/>
												<SettingSwitch
													label="夕方の通知"
													description="17:00（日本時間）"
													checked={prefs.TASK_EVENING}
													disabled={saving || !prefs.TASK}
													onCheckedChange={(next) =>
														changeType("TASK_EVENING", next)
													}
												/>
												{!prefs.TASK && (
													<p className="px-3 py-2 text-xs text-muted-foreground">
														課題通知が無効のため、朝・夕方の通知は停止中です。
													</p>
												)}
											</div>
										</div>
										<SettingSwitch
											label="日直のお知らせ"
											description="担当の日にお知らせ"
											checked={prefs.DAYSHIFT}
											disabled={saving}
											onCheckedChange={(next) => changeType("DAYSHIFT", next)}
										/>
									</div>
									<p className="text-xs leading-relaxed text-muted-foreground">
										通知の種類はメールとWeb
										Pushに共通です。配信方法と通知の種類の両方が有効な場合に配信されます。
									</p>
									{!emailEnabled && enabledCount === 0 && (
										<p className="rounded-lg border p-3 text-sm">
											有効な配信方法がありません。
										</p>
									)}
									{!prefs.TASK && !prefs.DAYSHIFT && (
										<p className="rounded-lg border p-3 text-sm">
											有効な通知の種類がありません。
										</p>
									)}
								</section>
							</div>
							<details className="group rounded-xl border">
								<summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-3 py-3 font-medium [&::-webkit-details-marker]:hidden">
									詳細操作・登録データ管理{" "}
									<ChevronDown
										aria-hidden="true"
										className="size-4 text-muted-foreground transition-transform group-open:rotate-180"
									/>
								</summary>
								<div className="space-y-4 border-t p-3">
									{otherDevices.length > 0 && (
										<div className="space-y-2">
											<h4 className="font-medium">その他の登録データ</h4>
											<p className="text-xs text-muted-foreground">
												メール通知の設定データや将来拡張用の端末を管理します。
											</p>
											<ul className="divide-y rounded-lg border">
												{otherDevices.map(deviceRow)}
											</ul>
										</div>
									)}
									<form className="space-y-3" onSubmit={addDevice}>
										<h4 className="font-medium">登録データを手動で追加</h4>
										<p className="text-xs leading-relaxed text-muted-foreground">
											保守作業用です。Web
											Pushの受信には、別途本人のブラウザーで購読登録が必要です。
										</p>
										<div className="grid gap-3 sm:grid-cols-2">
											<div className="space-y-1">
												<label htmlFor="admin-device-platform">種類</label>
												<Select
													value={platform}
													onValueChange={setPlatform}
													disabled={saving}
												>
													<SelectTrigger
														id="admin-device-platform"
														className="w-full"
													>
														<SelectValue />
													</SelectTrigger>
													<SelectContent>
														{Object.entries(platformNames).map(
															([value, title]) => (
																<SelectItem key={value} value={value}>
																	{title}
																</SelectItem>
															),
														)}
													</SelectContent>
												</Select>
											</div>
											<div className="space-y-1">
												<label htmlFor="admin-device-name">名前（任意）</label>
												<Input
													id="admin-device-name"
													value={name}
													onChange={(event) => setName(event.target.value)}
													disabled={saving}
													placeholder="例 Chrome / Windows"
												/>
											</div>
										</div>
										<div className="space-y-1">
											<label htmlFor="admin-device-payload">
												登録データ（JSON・任意）
											</label>
											<Textarea
												id="admin-device-payload"
												className="font-mono"
												value={payload}
												onChange={(event) => setPayload(event.target.value)}
												disabled={saving}
												placeholder={
													platform === "WEBPUSH" ? '"https://…"' : "JSON"
												}
											/>
											{platform === "WEBPUSH" && (
												<p className="text-xs text-muted-foreground">
													購読済みのendpointをJSON文字列で指定します。
												</p>
											)}
										</div>
										<SettingSwitch
											label="追加時から有効にする"
											checked={enabled}
											onCheckedChange={setEnabled}
											disabled={saving}
										/>
										<Button type="submit" variant="outline" disabled={saving}>
											登録データを追加
										</Button>
									</form>
								</div>
							</details>
						</>
					)}
				</div>
				<DialogFooter className="shrink-0 flex-col items-stretch sm:flex-row border-t px-5 py-3 sm:items-center sm:justify-between sm:px-6">
					<div className="min-w-0 text-xs leading-relaxed text-muted-foreground">
						{settings && error && (
							<p role="alert" className="text-destructive">
								{error}
							</p>
						)}
						<p>変更は操作ごとにすぐ保存されます。</p>
						<p role="status">{saving ? "変更を反映中…" : status}</p>
					</div>
					<Button
						variant="secondary"
						className="min-h-10"
						disabled={saving}
						onClick={onClose}
					>
						閉じる
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}
