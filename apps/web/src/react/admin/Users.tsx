"use client";
import * as React from "react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { toast } from "@/hooks/use-toast";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { MoreVertical } from "lucide-react";
import { useIsMobile } from "@/hooks/use-mobile";
import {
  Drawer,
  DrawerContent,
  DrawerFooter,
  DrawerHeader,
  DrawerTitle,
} from "@/components/ui/drawer";
import {
  Pagination,
  PaginationContent,
  PaginationItem,
  PaginationNext,
  PaginationPrevious,
} from "@/components/ui/pagination";
import AdminNotificationSettings from "./NotificationSettings";
import {
  blockUser,
  bulkCreateUsers,
  createUser,
  deleteUser,
  restoreUser,
  loadAdminUsers,
  setBuiltInRole,
  setCustomRole as setCustomRoleRequest,
  unblockUser as unblockUserRequest,
  updateUser,
  type AdminUser as AUser,
} from "@/features/admin-users/api";

const sortableColumns = [
  { key: "id", label: "ID" },
  { key: "email", label: "メール" },
  { key: "display_name", label: "表示名" },
] as const;

export default function AdminUsers() {
  const [q, setQ] = React.useState("");
  const [appliedQuery, setAppliedQuery] = React.useState("");
  const [items, setItems] = React.useState<AUser[]>([]);
  const [loading, setLoading] = React.useState(false);
  const [page, setPage] = React.useState(1);
  const [pageSize] = React.useState(20);
  const [total, setTotal] = React.useState(0);
  const hasPrevious = page > 1;
  const hasNext = page * pageSize < total;
  const actionUserId = React.useRef<number | null>(null);
  const [sortBy, setSortBy] = React.useState<
    "id" | "email" | "display_name" | "created_at" | null
  >(null);
  const [sortDir, setSortDir] = React.useState<"asc" | "desc" | null>(null);

  // Dialog/Drawer responsive states
  const [openEdit, setOpenEdit] = React.useState(false);
  const [editTarget, setEditTarget] = React.useState<AUser | null>(null);
  const [editEmail, setEditEmail] = React.useState("");
  const [editDisplayName, setEditDisplayName] = React.useState("");
  const [editLang, setEditLang] = React.useState("ja");
  const [editEmailLogin, setEditEmailLogin] = React.useState(true);

  const [openCreate, setOpenCreate] = React.useState(false);
  const [newEmail, setNewEmail] = React.useState("");
  const [newDisplayName, setNewDisplayName] = React.useState("");
  const [newLang, setNewLang] = React.useState("ja");

  const [openBulk, setOpenBulk] = React.useState(false);
  const [bulkCsv, setBulkCsv] = React.useState("");

  const [restoreTarget, setRestoreTarget] = React.useState<AUser | null>(null);
  const [restoring, setRestoring] = React.useState(false);
  const [openDelete, setOpenDelete] = React.useState(false);
  const [deleteTarget, setDeleteTarget] = React.useState<AUser | null>(null);
  const [deleteHard, setDeleteHard] = React.useState(false);
  const [deleteConfirm, setDeleteConfirm] = React.useState("");

  // Block user dialog
  const [openBlock, setOpenBlock] = React.useState(false);
  const [blockTarget, setBlockTarget] = React.useState<AUser | null>(null);
  const [blockReason, setBlockReason] = React.useState("");

  // Notification settings dialog/drawer
  const isMobile = useIsMobile();
  const [notifTarget, setNotifTarget] = React.useState<AUser | null>(null);

  // Custom role dialogs
  const [openCustomAdd, setOpenCustomAdd] = React.useState(false);
  const [openCustomRemove, setOpenCustomRemove] = React.useState(false);
  const [customTarget, setCustomTarget] = React.useState<AUser | null>(null);
  const [customRole, setCustomRole] = React.useState("");

  // The menu item that opened the dialog is unmounted when the menu closes.
  function restoreActionFocus(event: Event) {
    event.preventDefault();
    const trigger = document.getElementById(`admin-user-actions-${actionUserId.current}`);
    (trigger ?? document.getElementById("admin-user-search"))?.focus();
  }

  async function load() {
    setLoading(true);
    try {
      const d = await loadAdminUsers({
        query: appliedQuery || undefined,
        sortBy: sortBy || undefined,
        sortDir: sortDir || undefined,
        page,
        pageSize,
      });
      setItems(d.adminUsersPaginated?.items || []);
      setTotal(d.adminUsersPaginated?.total || 0);
    } catch (e: any) {
      toast({
        variant: "destructive",
        title: "読み込みに失敗しました",
        description: e?.message,
      });
    } finally {
      setLoading(false);
    }
  }
  React.useEffect(() => {
    load();
  }, [page, sortBy, sortDir, appliedQuery]);

  async function addRole(id: number, role: string) {
    try {
      await setBuiltInRole(id, role, true);
      load();
    } catch (e: any) {
      toast({
        variant: "destructive",
        title: "付与に失敗しました",
        description: e?.message,
      });
    }
  }
  async function removeRole(id: number, role: string) {
    try {
      await setBuiltInRole(id, role, false);
      load();
    } catch (e: any) {
      toast({
        variant: "destructive",
        title: "削除に失敗しました",
        description: e?.message,
      });
    }
  }
  function openBlockDialog(u: AUser) {
    setBlockTarget(u);
    setBlockReason("");
    setOpenBlock(true);
  }
  async function submitBlock() {
    if (!blockTarget) return;
    try {
      await blockUser(blockTarget.id, blockReason || undefined);
      setOpenBlock(false);
      setBlockTarget(null);
      setBlockReason("");
      load();
      toast({ title: "ブロックしました" });
    } catch (e: any) {
      toast({
        variant: "destructive",
        title: "ブロックに失敗しました",
        description: e?.message,
      });
    }
  }
  async function unblockUser(id: number) {
    try {
      await unblockUserRequest(id);
      load();
    } catch (e: any) {
      toast({
        variant: "destructive",
        title: "解除に失敗しました",
        description: e?.message,
      });
    }
  }

  function toggleSort(key: "id" | "email" | "display_name" | "created_at") {
    if (sortBy !== key) {
      setSortBy(key);
      setSortDir("asc");
      setPage(1);
      return;
    }
    if (sortDir === "asc") setSortDir("desc");
    else if (sortDir === "desc") {
      setSortBy(null);
      setSortDir(null);
    } else setSortDir("asc");
    setPage(1);
  }

  function openEditDialog(u: AUser) {
    setEditTarget(u);
    setEditEmail(u.email || "");
    setEditDisplayName(u.display_name || "");
    setEditLang((u.notification_lang as string) || "ja");
    setEditEmailLogin(!!u.email_login_enabled);
    setOpenEdit(true);
  }

  async function submitEdit() {
    if (!editTarget) return;
    try {
      await updateUser(editTarget.id, {
        email: editEmail || undefined,
        displayName: editDisplayName || undefined,
        language: editLang || undefined,
        emailLogin: editEmailLogin,
      });
      setOpenEdit(false);
      load();
      toast({ title: "更新しました" });
    } catch (e: any) {
      toast({
        variant: "destructive",
        title: "更新に失敗しました",
        description: e?.message,
      });
    }
  }

  const editUserForm = (
    <div className="space-y-3">
      <div>
        <label className="block text-sm mb-1" htmlFor="edit-user-email">
          メール
        </label>
        <Input
          id="edit-user-email"
          value={editEmail}
          onChange={(e) => setEditEmail(e.target.value)}
        />
      </div>
      <div>
        <label className="block text-sm mb-1" htmlFor="edit-user-name">
          表示名
        </label>
        <Input
          id="edit-user-name"
          value={editDisplayName}
          onChange={(e) => setEditDisplayName(e.target.value)}
        />
      </div>
      <div>
        <label className="block text-sm mb-1" htmlFor="edit-user-language">
          表示言語
        </label>
        <Select value={editLang} onValueChange={setEditLang}>
          <SelectTrigger id="edit-user-language">
            <SelectValue placeholder="言語" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="ja">日本語</SelectItem>
            <SelectItem value="en">English</SelectItem>
          </SelectContent>
        </Select>
      </div>
      <div className="flex items-center gap-2">
        <Switch
          checked={editEmailLogin}
          onCheckedChange={setEditEmailLogin}
          id="email-login"
        />
        <label htmlFor="email-login" className="text-sm">
          メールログインを許可
        </label>
      </div>
    </div>
  );

  async function submitCreate() {
    if (!newEmail.trim()) {
      toast({ variant: "destructive", title: "メールは必須です" });
      return;
    }
    try {
      await createUser(
        newEmail.trim(),
        newDisplayName || undefined,
        newLang || undefined,
      );
      setOpenCreate(false);
      setNewEmail("");
      setNewDisplayName("");
      setNewLang("ja");
      setPage(1);
      load();
      toast({ title: "作成しました" });
    } catch (e: any) {
      toast({
        variant: "destructive",
        title: "作成に失敗しました",
        description: e?.message,
      });
    }
  }

  async function submitBulk() {
    if (!bulkCsv.trim()) {
      toast({ variant: "destructive", title: "CSVを入力してください" });
      return;
    }
    try {
      const result = await bulkCreateUsers(bulkCsv);
      setOpenBulk(false);
      setBulkCsv("");
      load();
      const errs = result.errors || [];
      toast({
        title: `作成 ${result.created || 0} 件`,
        description: errs.length ? errs.join("\n") : undefined,
      });
    } catch (e: any) {
      toast({
        variant: "destructive",
        title: "一括作成に失敗しました",
        description: e?.message,
      });
    }
  }

  async function applyCustomRole(
    userId: number,
    role: string,
    enabled: boolean
  ) {
    try {
      await setCustomRoleRequest(userId, role, enabled);
      load();
    } catch (e: any) {
      toast({
        variant: "destructive",
        title: enabled ? "付与に失敗しました" : "削除に失敗しました",
        description: e?.message,
      });
    }
  }

  function openCustomAddDialog(u: AUser) {
    setCustomTarget(u);
    setCustomRole("");
    setOpenCustomAdd(true);
  }
  function openCustomRemoveDialog(u: AUser) {
    setCustomTarget(u);
    setCustomRole("");
    setOpenCustomRemove(true);
  }

  async function submitCustomAdd() {
    if (!customTarget) return;
    const role = customRole.trim();
    if (!role) {
      toast({ variant: "destructive", title: "ロール名を入力してください" });
      return;
    }
    await applyCustomRole(customTarget.id, role, true);
    setOpenCustomAdd(false);
  }
  async function submitCustomRemove() {
    if (!customTarget) return;
    const role = customRole.trim();
    if (!role) {
      toast({ variant: "destructive", title: "ロール名を入力してください" });
      return;
    }
    await applyCustomRole(customTarget.id, role, false);
    setOpenCustomRemove(false);
  }

  function selectDeleteMethod(hard: boolean) {
    setDeleteHard(hard);
    setDeleteConfirm("");
  }

  function openDeleteDialog(u: AUser) {
    setDeleteTarget(u);
    selectDeleteMethod(u.is_deleted);
    setOpenDelete(true);
  }

  async function submitRestore() {
    if (!restoreTarget || restoring) return;
    setRestoring(true);
    try {
      await restoreUser(restoreTarget.id);
      setRestoreTarget(null);
      await load();
      toast({ title: "ユーザーを復元しました" });
    } catch (e: any) {
      toast({
        variant: "destructive",
        title: "復元に失敗しました",
        description: e?.message,
      });
    } finally {
      setRestoring(false);
    }
  }

  async function submitDelete() {
    if (!deleteTarget) return;
    if (deleteConfirm !== "削除") {
      toast({
        variant: "destructive",
        title: "確認の文字列を入力してください（削除）",
      });
      return;
    }
    try {
      await deleteUser(deleteTarget.id, deleteHard);
      setOpenDelete(false);
      load();
      toast({ title: "削除しました" });
    } catch (e: any) {
      toast({
        variant: "destructive",
        title: "削除に失敗しました",
        description: e?.message,
      });
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-semibold">ユーザー管理</h1>
        <div className="flex gap-2">
          <Dialog open={openBulk} onOpenChange={setOpenBulk}>
            <DialogTrigger asChild>
              <Button variant="secondary">CSV一括追加</Button>
            </DialogTrigger>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>CSV一括追加</DialogTitle>
              </DialogHeader>
              <div className="space-y-2">
                <p className="text-sm text-muted-foreground">
                  1行につき1ユーザー。フォーマット: email,display_name,lang
                </p>
                <Textarea
                  value={bulkCsv}
                  onChange={(e) => setBulkCsv(e.target.value)}
                  rows={8}
                  placeholder={`a@example.com,山田太郎,ja\nb@example.com,John,en`}
                />
              </div>
              <DialogFooter>
                <Button onClick={submitBulk}>実行</Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
          <Dialog open={openCreate} onOpenChange={setOpenCreate}>
            <DialogTrigger asChild>
              <Button>ユーザー追加</Button>
            </DialogTrigger>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>ユーザー追加</DialogTitle>
              </DialogHeader>
              <div className="space-y-3">
                <div>
                  <label className="block text-sm mb-1" htmlFor="create-user-email">
                    メール
                  </label>
                  <Input
                    id="create-user-email"
                    value={newEmail}
                    onChange={(e) => setNewEmail(e.target.value)}
                    placeholder="example@example.com"
                  />
                </div>
                <div>
                  <label className="block text-sm mb-1" htmlFor="create-user-name">
                    表示名
                  </label>
                  <Input
                    id="create-user-name"
                    value={newDisplayName}
                    onChange={(e) => setNewDisplayName(e.target.value)}
                    placeholder="山田 太郎"
                  />
                </div>
                <div>
                  <label className="block text-sm mb-1" htmlFor="create-user-language">
                    表示言語
                  </label>
                  <Select value={newLang} onValueChange={setNewLang}>
                    <SelectTrigger id="create-user-language">
                      <SelectValue placeholder="言語" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="ja">日本語</SelectItem>
                      <SelectItem value="en">English</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>
              <DialogFooter>
                <Button onClick={submitCreate}>作成</Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </div>
      </div>
      <Card className="p-4 space-y-3">
        <form className="flex flex-wrap gap-2 items-end" onSubmit={(event) => {
          event.preventDefault();
          setPage(1);
          setAppliedQuery(q.trim());
        }}>
          <div className="flex-1 min-w-60">
            <label htmlFor="admin-user-search" className="block text-sm mb-1">検索（メール/表示名）</label>
            <Input
              id="admin-user-search"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="example@example.com"
            />
          </div>
          <Button type="submit" disabled={loading}>
            検索
          </Button>
          {(q || appliedQuery) && <Button type="button" variant="outline" onClick={() => {
            setQ("");
            setPage(1);
            setAppliedQuery("");
          }}>クリア</Button>}
        </form>
      </Card>
      <Card className="p-0 overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              {sortableColumns.map(({ key, label }) => {
                const direction = sortBy === key ? sortDir : null;
                return (
                  <TableHead
                    key={key}
                    className="px-0"
                    aria-sort={
                      direction === "asc" ? "ascending" :
                      direction === "desc" ? "descending" : undefined
                    }
                  >
                    <button
                      type="button"
                      className="h-10 w-full cursor-pointer px-2 text-left focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-current"
                      onClick={() => toggleSort(key)}
                    >
                      {label}
                      {direction && (
                        <span aria-hidden="true">{direction === "asc" ? " ▲" : " ▼"}</span>
                      )}
                    </button>
                  </TableHead>
                );
              })}
              <TableHead>ロール</TableHead>
              <TableHead>言語</TableHead>
              <TableHead>メールログイン</TableHead>
              <TableHead>ブロック</TableHead>
              <TableHead>状態</TableHead>
              <TableHead className="text-right">操作</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {loading ? (
              <TableRow>
                <TableCell
                  colSpan={9}
                  className="text-center text-sm text-muted-foreground"
                >
                  読み込み中…
                </TableCell>
              </TableRow>
            ) : items.length === 0 ? (
              <TableRow>
                <TableCell
                  colSpan={9}
                  className="text-center text-sm text-muted-foreground"
                >
                  該当するユーザーがいません
                </TableCell>
              </TableRow>
            ) : (
              items.map((u) => (
                <TableRow key={u.id}>
                  <TableCell>{u.id}</TableCell>
                  <TableCell>{u.email}</TableCell>
                  <TableCell>{u.display_name || "-"}</TableCell>
                  <TableCell className="max-w-[240px] truncate">
                    {(u.roles || []).join(", ")}
                  </TableCell>
                  <TableCell>{u.notification_lang || "-"}</TableCell>
                  <TableCell>
                    {u.email_login_enabled ? "有効" : "無効"}
                  </TableCell>
                  <TableCell>{u.is_blocked ? "Yes" : "No"}</TableCell>
                  <TableCell>{u.is_deleted ? "削除済み" : "有効"}</TableCell>
                  <TableCell className="text-right">
                    <DropdownMenu
                      onOpenChange={(open) => {
                        if (open) actionUserId.current = u.id;
                      }}
                    >
                      <DropdownMenuTrigger asChild>
                        <Button id={`admin-user-actions-${u.id}`} size="icon" variant="ghost" aria-label="操作">
                          <MoreVertical className="h-4 w-4" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem onClick={() => openEditDialog(u)}>
                          編集
                        </DropdownMenuItem>
                        <DropdownMenuItem onClick={() => setNotifTarget(u)}>
                          通知設定
                        </DropdownMenuItem>
                        {(() => {
                          const roles = u.roles || [];
                          const hasAdmin = roles.includes("admin");
                          const hasManager = roles.includes("manager");
                          return (
                            <>
                              {hasAdmin ? (
                                <DropdownMenuItem
                                  onClick={() => removeRole(u.id, "admin")}
                                >
                                  Admin削除
                                </DropdownMenuItem>
                              ) : (
                                <DropdownMenuItem
                                  onClick={() => addRole(u.id, "admin")}
                                >
                                  Admin付与
                                </DropdownMenuItem>
                              )}
                              {hasManager ? (
                                <DropdownMenuItem
                                  onClick={() => removeRole(u.id, "manager")}
                                >
                                  Manager削除
                                </DropdownMenuItem>
                              ) : (
                                <DropdownMenuItem
                                  onClick={() => addRole(u.id, "manager")}
                                >
                                  Manager付与
                                </DropdownMenuItem>
                              )}
                            </>
                          );
                        })()}
                        <DropdownMenuItem
                          onClick={() => openCustomAddDialog(u)}
                        >
                          カスタムロール追加
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          onClick={() => openCustomRemoveDialog(u)}
                        >
                          カスタムロール削除
                        </DropdownMenuItem>
                        {u.is_blocked ? (
                          <DropdownMenuItem onClick={() => unblockUser(u.id)}>
                            ブロック解除
                          </DropdownMenuItem>
                        ) : (
                          <DropdownMenuItem
                            className="text-destructive focus:text-destructive"
                            onClick={() => openBlockDialog(u)}
                          >
                            ブロック
                          </DropdownMenuItem>
                        )}
                        {u.is_deleted && (
                          <DropdownMenuItem onClick={() => setRestoreTarget(u)}>
                            復元…
                          </DropdownMenuItem>
                        )}
                        <DropdownMenuItem
                          className="text-destructive focus:text-destructive"
                          onClick={() => openDeleteDialog(u)}
                        >
                          {u.is_deleted ? "物理削除…" : "削除…"}
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </Card>

      <Pagination className="mt-3" aria-label="ユーザー一覧のページ切り替え">
        <PaginationContent>
          <PaginationItem>
            <PaginationPrevious
              href="#"
              text="前のページ"
              aria-label="前のページ"
              aria-disabled={!hasPrevious}
              tabIndex={hasPrevious ? undefined : -1}
              onClick={(e) => {
                e.preventDefault();
                if (hasPrevious) setPage((p) => p - 1);
              }}
              className="aria-disabled:pointer-events-none aria-disabled:opacity-50"
            />
          </PaginationItem>
          <PaginationItem>
            <span className="px-3 py-2 text-sm text-muted-foreground">
              {total} 件中 {items.length > 0 ? (page - 1) * pageSize + 1 : 0}–
              {Math.min(page * pageSize, total)} を表示
            </span>
          </PaginationItem>
          <PaginationItem>
            <PaginationNext
              href="#"
              text="次のページ"
              aria-label="次のページ"
              aria-disabled={!hasNext}
              tabIndex={hasNext ? undefined : -1}
              onClick={(e) => {
                e.preventDefault();
                if (hasNext) setPage((p) => p + 1);
              }}
              className="aria-disabled:pointer-events-none aria-disabled:opacity-50"
            />
          </PaginationItem>
        </PaginationContent>
      </Pagination>

      {isMobile ? (
        <Drawer open={openEdit} onOpenChange={setOpenEdit} autoFocus>
          <DrawerContent onCloseAutoFocus={restoreActionFocus}>
            <DrawerHeader className="text-left">
              <DrawerTitle>ユーザー編集</DrawerTitle>
            </DrawerHeader>
            <div className="px-4 pb-4">{editUserForm}</div>
            <DrawerFooter>
              <Button onClick={submitEdit}>更新</Button>
            </DrawerFooter>
          </DrawerContent>
        </Drawer>
      ) : (
        <Dialog open={openEdit} onOpenChange={setOpenEdit}>
          <DialogContent onCloseAutoFocus={restoreActionFocus}>
            <DialogHeader>
              <DialogTitle>ユーザー編集</DialogTitle>
            </DialogHeader>
            {editUserForm}
            <DialogFooter>
              <Button onClick={submitEdit}>更新</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}

      {notifTarget && (
        <AdminNotificationSettings
          key={notifTarget.id}
          user={notifTarget}
          onClose={() => setNotifTarget(null)}
          onCloseAutoFocus={() => document.getElementById(`admin-user-actions-${notifTarget.id}`)?.focus()}
        />
      )}

      <Dialog
        open={!!restoreTarget}
        onOpenChange={(open) => {
          if (!open && !restoring) setRestoreTarget(null);
        }}
      >
        <DialogContent onCloseAutoFocus={restoreActionFocus}>
          <DialogHeader>
            <DialogTitle>ユーザーを復元</DialogTitle>
          </DialogHeader>
          <DialogDescription>
            {restoreTarget?.email} を復元します。再ログインが必要です。削除時に失効したセッション・APIキーなどは復活しません。ブロック設定は維持されます。
          </DialogDescription>
          <DialogFooter>
            <Button
              variant="outline"
              disabled={restoring}
              onClick={() => setRestoreTarget(null)}
            >
              キャンセル
            </Button>
            <Button disabled={restoring} onClick={submitRestore}>
              {restoring ? "復元中…" : "復元"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={openDelete} onOpenChange={setOpenDelete}>
        <DialogContent onCloseAutoFocus={restoreActionFocus}>
          <DialogHeader>
            <DialogTitle>ユーザー削除</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <fieldset className="text-sm">
              <legend>削除方法</legend>
              <div className="flex flex-wrap gap-x-4">
                <label className="inline-flex min-h-9 items-center gap-2">
                  <input
                    type="radio"
                    name="delete-method"
                    value="soft"
                    checked={!deleteHard}
                    onChange={() => selectDeleteMethod(false)}
                    disabled={deleteTarget?.is_deleted}
                  />
                  ソフト削除 (フラグ設定)
                </label>
                <label className="inline-flex min-h-9 items-center gap-2">
                  <input
                    type="radio"
                    name="delete-method"
                    value="hard"
                    checked={deleteHard}
                    onChange={() => selectDeleteMethod(true)}
                  />
                  物理削除
                </label>
              </div>
            </fieldset>
            <div>
              <label className="block text-sm mb-1" htmlFor="delete-user-confirm">
                確認のため「削除」と入力
              </label>
              <Input
                id="delete-user-confirm"
                value={deleteConfirm}
                onChange={(e) => setDeleteConfirm(e.target.value)}
                placeholder="削除"
              />
            </div>
          </div>
          <DialogFooter>
            <Button
              variant="destructive"
              disabled={deleteConfirm !== "削除"}
              onClick={submitDelete}
            >
              {deleteHard ? "物理削除する" : "ソフト削除する"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Custom Role Add Dialog */}
      <Dialog open={openCustomAdd} onOpenChange={setOpenCustomAdd}>
        <DialogContent onCloseAutoFocus={restoreActionFocus}>
          <DialogHeader>
            <DialogTitle>カスタムロールを追加</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <div className="text-sm text-muted-foreground">
              対象: {customTarget?.email || "-"}
            </div>
            <div>
              <label className="block text-sm mb-1" htmlFor="add-custom-role">
                ロール名
              </label>
              <Input
                id="add-custom-role"
                value={customRole}
                onChange={(e) => setCustomRole(e.target.value)}
                placeholder="例: reviewer"
              />
            </div>
          </div>
          <DialogFooter>
            <Button onClick={submitCustomAdd}>追加</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Custom Role Remove Dialog */}
      <Dialog open={openCustomRemove} onOpenChange={setOpenCustomRemove}>
        <DialogContent onCloseAutoFocus={restoreActionFocus}>
          <DialogHeader>
            <DialogTitle>カスタムロールを削除</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <div className="text-sm text-muted-foreground">
              対象: {customTarget?.email || "-"}
            </div>
            <div>
              <label className="block text-sm mb-1" htmlFor="remove-custom-role">
                ロール名
              </label>
              <Input
                id="remove-custom-role"
                value={customRole}
                onChange={(e) => setCustomRole(e.target.value)}
                placeholder="例: reviewer"
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="destructive" onClick={submitCustomRemove}>
              削除
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Block User Dialog */}
      <Dialog open={openBlock} onOpenChange={setOpenBlock}>
        <DialogContent onCloseAutoFocus={restoreActionFocus}>
          <DialogHeader>
            <DialogTitle>ユーザーをブロック</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <div className="text-sm text-muted-foreground">
              対象: {blockTarget?.email || "-"}
            </div>
            <div>
              <label className="block text-sm mb-1" htmlFor="block-user-reason">
                理由（任意）
              </label>
              <Input
                id="block-user-reason"
                value={blockReason}
                onChange={(e) => setBlockReason(e.target.value)}
                placeholder="例: 規約違反"
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="destructive" onClick={submitBlock}>
              ブロック
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
